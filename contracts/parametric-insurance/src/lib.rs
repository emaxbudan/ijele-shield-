#![no_std]

mod types;

pub use types::{ContractConfig, DataKey, Error, Policy, PolicyStatus, PoolState, TriggerType};

use soroban_sdk::{contract, contractimpl, symbol_short, token, Address, Env, Symbol, Vec};

const INSTANCE_LIFETIME_THRESHOLD: u32 = 17_280; // ~1 day
const INSTANCE_BUMP_AMOUNT: u32 = 518_400; // ~30 days
const PERSISTENT_LIFETIME_THRESHOLD: u32 = 17_280;
const PERSISTENT_BUMP_AMOUNT: u32 = 518_400;

const MIN_DURATION_SECS: u64 = 60;
const MAX_DURATION_SECS: u64 = 7_776_000; // 90 days
const SECS_PER_WEEK: u64 = 604_800;

#[contract]
pub struct ParametricInsuranceContract;

#[contractimpl]
impl ParametricInsuranceContract {
    /// Initialize the underwriting pool and oracle configuration.
    pub fn initialize(
        env: Env,
        admin: Address,
        oracle: Address,
        token: Address,
    ) -> Result<(), Error> {
        if env.storage().instance().has(&DataKey::Config) {
            return Err(Error::AlreadyInitialized);
        }

        let config = ContractConfig {
            admin,
            oracle,
            token,
        };
        let pool = PoolState {
            total_liquidity: 0,
            locked_collateral: 0,
            total_shares: 0,
            active_policies: 0,
            total_policies: 0,
            total_payouts: 0,
            total_premiums: 0,
        };

        env.storage().instance().set(&DataKey::Config, &config);
        env.storage().instance().set(&DataKey::PoolState, &pool);
        Self::bump_instance(&env);

        Ok(())
    }

    /// Update the authorized oracle address (admin only).
    pub fn set_oracle(env: Env, new_oracle: Address) -> Result<(), Error> {
        let mut config = Self::load_config(&env)?;
        config.admin.require_auth();

        config.oracle = new_oracle.clone();
        env.storage().instance().set(&DataKey::Config, &config);
        Self::bump_instance(&env);

        env.events()
            .publish((symbol_short!("oracle"), symbol_short!("updated")), new_oracle);

        Ok(())
    }

    /// Deposit underwriting liquidity into the pool and receive LP shares.
    pub fn deposit_liquidity(env: Env, provider: Address, amount: i128) -> Result<i128, Error> {
        provider.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        let config = Self::load_config(&env)?;
        let mut pool = Self::load_pool(&env)?;

        let shares = if pool.total_shares == 0 || pool.total_liquidity == 0 {
            amount
        } else {
            amount
                .checked_mul(pool.total_shares)
                .and_then(|v| v.checked_div(pool.total_liquidity))
                .ok_or(Error::InvalidAmount)?
        };

        if shares <= 0 {
            return Err(Error::InvalidAmount);
        }

        let token_client = token::Client::new(&env, &config.token);
        token_client.transfer(&provider, &env.current_contract_address(), &amount);

        let prev_shares = Self::get_lp_shares(env.clone(), provider.clone());
        let new_shares = prev_shares + shares;
        Self::save_lp_shares(&env, &provider, new_shares);

        pool.total_liquidity += amount;
        pool.total_shares += shares;
        Self::save_pool(&env, &pool);

        env.events().publish(
            (symbol_short!("lp"), symbol_short!("deposit")),
            (provider, amount, shares),
        );

        Ok(shares)
    }

    /// Burn LP shares to withdraw proportional unlocked liquidity from the pool.
    pub fn withdraw_liquidity(env: Env, provider: Address, shares: i128) -> Result<i128, Error> {
        provider.require_auth();
        if shares <= 0 {
            return Err(Error::InvalidAmount);
        }

        let config = Self::load_config(&env)?;
        let mut pool = Self::load_pool(&env)?;

        let provider_shares = Self::get_lp_shares(env.clone(), provider.clone());
        if provider_shares < shares {
            return Err(Error::InsufficientShares);
        }

        let amount = shares
            .checked_mul(pool.total_liquidity)
            .and_then(|v| v.checked_div(pool.total_shares))
            .ok_or(Error::InvalidAmount)?;

        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        let unlocked = pool.total_liquidity - pool.locked_collateral;
        if amount > unlocked {
            return Err(Error::InsufficientUnlockedLiquidity);
        }

        Self::save_lp_shares(&env, &provider, provider_shares - shares);
        pool.total_liquidity -= amount;
        pool.total_shares -= shares;
        Self::save_pool(&env, &pool);

        let token_client = token::Client::new(&env, &config.token);
        token_client.transfer(&env.current_contract_address(), &provider, &amount);

        env.events().publish(
            (symbol_short!("lp"), symbol_short!("withdraw")),
            (provider, amount, shares),
        );

        Ok(amount)
    }

    /// Calculate the deterministic premium for a given trigger, coverage amount, and duration.
    pub fn quote_premium(
        _env: Env,
        trigger_type: TriggerType,
        coverage_amount: i128,
        duration_secs: u64,
    ) -> Result<i128, Error> {
        if coverage_amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        if !(MIN_DURATION_SECS..=MAX_DURATION_SECS).contains(&duration_secs) {
            return Err(Error::InvalidDuration);
        }

        let base_bps: i128 = match trigger_type {
            TriggerType::Drought => 800,
            TriggerType::Flood => 600,
            TriggerType::Heatwave => 700,
        };

        let weeks = (duration_secs / SECS_PER_WEEK) as i128;
        let duration_bps = (weeks * 50).min(400);
        let total_bps = base_bps + duration_bps;

        let raw = coverage_amount
            .checked_mul(total_bps)
            .and_then(|v| v.checked_div(10_000))
            .ok_or(Error::InvalidAmount)?;

        Ok(raw.max(1))
    }

    /// Purchase a 100%-collateralized parametric weather insurance policy.
    #[allow(clippy::too_many_arguments)]
    pub fn purchase_policy(
        env: Env,
        holder: Address,
        region_code: Symbol,
        latitude_e4: i32,
        longitude_e4: i32,
        trigger_type: TriggerType,
        threshold: i64,
        coverage_amount: i128,
        duration_secs: u64,
    ) -> Result<u64, Error> {
        holder.require_auth();

        let config = Self::load_config(&env)?;
        let mut pool = Self::load_pool(&env)?;

        let premium = Self::quote_premium(env.clone(), trigger_type, coverage_amount, duration_secs)?;

        let available = pool.total_liquidity - pool.locked_collateral;
        if coverage_amount > available {
            return Err(Error::InsufficientUnlockedLiquidity);
        }

        let token_client = token::Client::new(&env, &config.token);
        token_client.transfer(&holder, &env.current_contract_address(), &premium);

        pool.total_policies += 1;
        let policy_id = pool.total_policies;
        pool.total_liquidity += premium;
        pool.total_premiums += premium;
        pool.locked_collateral += coverage_amount;
        pool.active_policies += 1;
        Self::save_pool(&env, &pool);

        let start_ts = env.ledger().timestamp();
        let end_ts = start_ts + duration_secs;

        let policy = Policy {
            id: policy_id,
            holder: holder.clone(),
            region_code,
            latitude_e4,
            longitude_e4,
            trigger_type,
            threshold,
            premium,
            payout: coverage_amount,
            start_ts,
            end_ts,
            status: PolicyStatus::Active,
            observed_value: None,
        };

        Self::save_policy(&env, &policy);
        Self::append_user_policy(&env, &holder, policy_id);

        env.events().publish(
            (symbol_short!("policy"), symbol_short!("created")),
            (policy_id, holder, coverage_amount, premium),
        );

        Ok(policy_id)
    }

    /// Resolve an active policy using an oracle-reported weather observation.
    pub fn resolve_policy(
        env: Env,
        policy_id: u64,
        observed_value: i64,
    ) -> Result<PolicyStatus, Error> {
        let config = Self::load_config(&env)?;
        config.oracle.require_auth();

        let mut policy = Self::load_policy(&env, policy_id)?;
        if policy.status != PolicyStatus::Active {
            return Err(Error::PolicyNotActive);
        }

        let now = env.ledger().timestamp();
        let triggered = match policy.trigger_type {
            TriggerType::Drought => {
                // Drought can only be evaluated once the full observation window has elapsed.
                if now < policy.end_ts {
                    return Err(Error::PolicyWindowNotEnded);
                }
                observed_value < policy.threshold
            }
            TriggerType::Flood | TriggerType::Heatwave => {
                let is_breach = observed_value > policy.threshold;
                if !is_breach && now < policy.end_ts {
                    return Err(Error::PolicyWindowNotEnded);
                }
                is_breach
            }
        };

        let mut pool = Self::load_pool(&env)?;
        pool.locked_collateral -= policy.payout;
        pool.active_policies -= 1;
        policy.observed_value = Some(observed_value);

        if triggered {
            policy.status = PolicyStatus::PaidOut;
            pool.total_liquidity -= policy.payout;
            pool.total_payouts += policy.payout;

            let token_client = token::Client::new(&env, &config.token);
            token_client.transfer(&env.current_contract_address(), &policy.holder, &policy.payout);
        } else {
            policy.status = PolicyStatus::ExpiredNoClaim;
        }

        Self::save_policy(&env, &policy);
        Self::save_pool(&env, &pool);

        env.events().publish(
            (symbol_short!("policy"), symbol_short!("resolved")),
            (policy_id, observed_value, triggered),
        );

        Ok(policy.status)
    }

    pub fn get_config(env: Env) -> Result<ContractConfig, Error> {
        Self::load_config(&env)
    }

    pub fn get_pool_state(env: Env) -> Result<PoolState, Error> {
        Self::load_pool(&env)
    }

    pub fn get_lp_shares(env: Env, provider: Address) -> i128 {
        let key = DataKey::LpShares(provider);
        let shares = env.storage().persistent().get(&key).unwrap_or(0);
        if shares > 0 {
            env.storage().persistent().extend_ttl(
                &key,
                PERSISTENT_LIFETIME_THRESHOLD,
                PERSISTENT_BUMP_AMOUNT,
            );
        }
        shares
    }

    pub fn get_policy(env: Env, policy_id: u64) -> Result<Policy, Error> {
        Self::load_policy(&env, policy_id)
    }

    pub fn get_user_policies(env: Env, holder: Address) -> Vec<u64> {
        let key = DataKey::UserPolicies(holder);
        env.storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| Vec::new(&env))
    }

    fn load_config(env: &Env) -> Result<ContractConfig, Error> {
        Self::bump_instance(env);
        env.storage()
            .instance()
            .get(&DataKey::Config)
            .ok_or(Error::NotInitialized)
    }

    fn load_pool(env: &Env) -> Result<PoolState, Error> {
        Self::bump_instance(env);
        env.storage()
            .instance()
            .get(&DataKey::PoolState)
            .ok_or(Error::NotInitialized)
    }

    fn save_pool(env: &Env, pool: &PoolState) {
        env.storage().instance().set(&DataKey::PoolState, pool);
        Self::bump_instance(env);
    }

    fn save_lp_shares(env: &Env, provider: &Address, shares: i128) {
        let key = DataKey::LpShares(provider.clone());
        env.storage().persistent().set(&key, &shares);
        env.storage().persistent().extend_ttl(
            &key,
            PERSISTENT_LIFETIME_THRESHOLD,
            PERSISTENT_BUMP_AMOUNT,
        );
    }

    fn load_policy(env: &Env, policy_id: u64) -> Result<Policy, Error> {
        let key = DataKey::Policy(policy_id);
        let policy = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::PolicyNotFound)?;
        env.storage().persistent().extend_ttl(
            &key,
            PERSISTENT_LIFETIME_THRESHOLD,
            PERSISTENT_BUMP_AMOUNT,
        );
        Ok(policy)
    }

    fn save_policy(env: &Env, policy: &Policy) {
        let key = DataKey::Policy(policy.id);
        env.storage().persistent().set(&key, policy);
        env.storage().persistent().extend_ttl(
            &key,
            PERSISTENT_LIFETIME_THRESHOLD,
            PERSISTENT_BUMP_AMOUNT,
        );
    }

    fn append_user_policy(env: &Env, holder: &Address, policy_id: u64) {
        let key = DataKey::UserPolicies(holder.clone());
        let mut ids: Vec<u64> = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| Vec::new(env));
        ids.push_back(policy_id);
        env.storage().persistent().set(&key, &ids);
        env.storage().persistent().extend_ttl(
            &key,
            PERSISTENT_LIFETIME_THRESHOLD,
            PERSISTENT_BUMP_AMOUNT,
        );
    }

    fn bump_instance(env: &Env) {
        if env.storage().instance().has(&DataKey::Config) {
            env.storage()
                .instance()
                .extend_ttl(INSTANCE_LIFETIME_THRESHOLD, INSTANCE_BUMP_AMOUNT);
        }
    }
}

#[cfg(test)]
mod test;
