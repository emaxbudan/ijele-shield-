#![no_std]

mod types;

pub use types::{ContractConfig, DataKey, Error, Policy, PolicyStatus, PoolState, TriggerType};

use soroban_sdk::{
    contract, contractevent, contractimpl, token, Address, BytesN, Env, Symbol, Vec,
};

const INSTANCE_LIFETIME_THRESHOLD: u32 = 17_280; // ~1 day
const INSTANCE_BUMP_AMOUNT: u32 = 518_400; // ~30 days
const PERSISTENT_LIFETIME_THRESHOLD: u32 = 17_280;
const PERSISTENT_BUMP_AMOUNT: u32 = 518_400;

const MIN_DURATION_SECS: u64 = 60;
const MAX_DURATION_SECS: u64 = 7_776_000; // 90 days
const MAX_LEAD_TIME_SECS: u64 = 604_800; // 7 days
const SECS_PER_WEEK: u64 = 604_800;
const MAX_ACTIVE_PAGE_LIMIT: u32 = 50;

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OracleUpdated {
    pub new_oracle: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AdminUpdated {
    pub new_admin: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PausedUpdated {
    pub paused: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LeadTimeUpdated {
    pub lead_time_secs: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LpDeposit {
    #[topic]
    pub provider: Address,
    pub amount: i128,
    pub shares: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LpWithdraw {
    #[topic]
    pub provider: Address,
    pub amount: i128,
    pub shares: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicyCreated {
    #[topic]
    pub policy_id: u64,
    #[topic]
    pub holder: Address,
    pub coverage_amount: i128,
    pub premium: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicyResolved {
    #[topic]
    pub policy_id: u64,
    pub observed_value: i64,
    pub triggered: bool,
}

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
            paused: false,
            lead_time_secs: 0,
        };
        let pool = PoolState {
            total_liquidity: 0,
            locked_collateral: 0,
            total_shares: 0,
            active_policies: 0,
            total_policies: 0,
            total_payouts: 0,
            total_premiums: 0,
            pending_premiums: 0,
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

        OracleUpdated { new_oracle }.publish(&env);

        Ok(())
    }

    /// Transfer contract admin role to a new address (admin only).
    pub fn set_admin(env: Env, new_admin: Address) -> Result<(), Error> {
        let mut config = Self::load_config(&env)?;
        config.admin.require_auth();

        config.admin = new_admin.clone();
        env.storage().instance().set(&DataKey::Config, &config);
        Self::bump_instance(&env);

        AdminUpdated { new_admin }.publish(&env);

        Ok(())
    }

    /// Pause or unpause new deposits and policy purchases (admin only).
    pub fn set_paused(env: Env, paused: bool) -> Result<(), Error> {
        let mut config = Self::load_config(&env)?;
        config.admin.require_auth();

        config.paused = paused;
        env.storage().instance().set(&DataKey::Config, &config);
        Self::bump_instance(&env);

        PausedUpdated { paused }.publish(&env);

        Ok(())
    }

    /// Set the lead time between policy purchase and observation window start (admin only).
    pub fn set_lead_time(env: Env, lead_time_secs: u64) -> Result<(), Error> {
        let mut config = Self::load_config(&env)?;
        config.admin.require_auth();

        if lead_time_secs > MAX_LEAD_TIME_SECS {
            return Err(Error::InvalidDuration);
        }

        config.lead_time_secs = lead_time_secs;
        env.storage().instance().set(&DataKey::Config, &config);
        Self::bump_instance(&env);

        LeadTimeUpdated { lead_time_secs }.publish(&env);

        Ok(())
    }

    /// Upgrade the contract WASM code (admin only).
    pub fn upgrade(env: Env, new_wasm_hash: BytesN<32>) -> Result<(), Error> {
        let config = Self::load_config(&env)?;
        config.admin.require_auth();

        env.deployer().update_current_contract_wasm(new_wasm_hash);
        Ok(())
    }

    /// Deposit underwriting liquidity into the pool and receive LP shares.
    pub fn deposit_liquidity(env: Env, provider: Address, amount: i128) -> Result<i128, Error> {
        provider.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        let config = Self::load_config(&env)?;
        if config.paused {
            return Err(Error::ContractPaused);
        }
        let mut pool = Self::load_pool(&env)?;

        let shares = if pool.total_shares == 0 || pool.total_liquidity == 0 {
            amount
        } else {
            amount
                .checked_mul(pool.total_shares)
                .and_then(|v| v.checked_div(pool.total_liquidity))
                .ok_or(Error::ArithmeticOverflow)?
        };

        if shares <= 0 {
            return Err(Error::InvalidAmount);
        }

        let token_client = token::Client::new(&env, &config.token);
        token_client.transfer(&provider, env.current_contract_address(), &amount);

        let prev_shares = Self::get_lp_shares(env.clone(), provider.clone());
        let new_shares = prev_shares
            .checked_add(shares)
            .ok_or(Error::ArithmeticOverflow)?;
        Self::save_lp_shares(&env, &provider, new_shares);

        pool.total_liquidity = pool
            .total_liquidity
            .checked_add(amount)
            .ok_or(Error::ArithmeticOverflow)?;
        pool.total_shares = pool
            .total_shares
            .checked_add(shares)
            .ok_or(Error::ArithmeticOverflow)?;
        Self::save_pool(&env, &pool);

        LpDeposit {
            provider,
            amount,
            shares,
        }
        .publish(&env);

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
            .ok_or(Error::ArithmeticOverflow)?;

        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        let unlocked = pool
            .total_liquidity
            .checked_sub(pool.locked_collateral)
            .ok_or(Error::ArithmeticOverflow)?;
        if amount > unlocked {
            return Err(Error::InsufficientUnlockedLiquidity);
        }

        let remaining_shares = provider_shares
            .checked_sub(shares)
            .ok_or(Error::ArithmeticOverflow)?;
        Self::save_lp_shares(&env, &provider, remaining_shares);
        pool.total_liquidity = pool
            .total_liquidity
            .checked_sub(amount)
            .ok_or(Error::ArithmeticOverflow)?;
        pool.total_shares = pool
            .total_shares
            .checked_sub(shares)
            .ok_or(Error::ArithmeticOverflow)?;
        Self::save_pool(&env, &pool);

        let token_client = token::Client::new(&env, &config.token);
        token_client.transfer(&env.current_contract_address(), &provider, &amount);

        LpWithdraw {
            provider,
            amount,
            shares,
        }
        .publish(&env);

        Ok(amount)
    }

    /// Calculate the deterministic risk-weighted premium for a given trigger, threshold, coverage amount, and duration.
    pub fn quote_premium(
        _env: Env,
        trigger_type: TriggerType,
        threshold: i64,
        coverage_amount: i128,
        duration_secs: u64,
    ) -> Result<i128, Error> {
        if coverage_amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        if !(MIN_DURATION_SECS..=MAX_DURATION_SECS).contains(&duration_secs) {
            return Err(Error::InvalidDuration);
        }
        Self::validate_threshold(trigger_type, threshold)?;

        let base_bps: i128 = match trigger_type {
            TriggerType::Drought => 800,
            TriggerType::Flood => 600,
            TriggerType::Heatwave => 700,
        };

        let weeks = (duration_secs / SECS_PER_WEEK) as i128;
        let duration_bps = (weeks * 50).min(400);

        let risk_bps: i128 = match trigger_type {
            TriggerType::Drought => (((threshold - 100) * 500) / 4_900).clamp(0, 500) as i128,
            TriggerType::Flood => {
                if threshold < 15_000 {
                    (((15_000 - threshold) * 500) / 13_000).clamp(0, 500) as i128
                } else {
                    0
                }
            }
            TriggerType::Heatwave => {
                if threshold < 4_500 {
                    (((4_500 - threshold) * 500) / 2_000).clamp(0, 500) as i128
                } else {
                    0
                }
            }
        };

        let total_bps = base_bps + duration_bps + risk_bps;

        let raw = coverage_amount
            .checked_mul(total_bps)
            .and_then(|v| v.checked_div(10_000))
            .ok_or(Error::ArithmeticOverflow)?;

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

        if !(-900_000..=900_000).contains(&latitude_e4)
            || !(-1_800_000..=1_800_000).contains(&longitude_e4)
        {
            return Err(Error::InvalidCoordinates);
        }

        let config = Self::load_config(&env)?;
        if config.paused {
            return Err(Error::ContractPaused);
        }
        let mut pool = Self::load_pool(&env)?;

        let premium = Self::quote_premium(
            env.clone(),
            trigger_type,
            threshold,
            coverage_amount,
            duration_secs,
        )?;

        let available = pool
            .total_liquidity
            .checked_sub(pool.locked_collateral)
            .ok_or(Error::ArithmeticOverflow)?;
        if coverage_amount > available {
            return Err(Error::InsufficientUnlockedLiquidity);
        }

        let token_client = token::Client::new(&env, &config.token);
        token_client.transfer(&holder, env.current_contract_address(), &premium);

        pool.total_policies = pool
            .total_policies
            .checked_add(1)
            .ok_or(Error::ArithmeticOverflow)?;
        let policy_id = pool.total_policies;
        pool.pending_premiums = pool
            .pending_premiums
            .checked_add(premium)
            .ok_or(Error::ArithmeticOverflow)?;
        pool.total_premiums = pool
            .total_premiums
            .checked_add(premium)
            .ok_or(Error::ArithmeticOverflow)?;
        pool.locked_collateral = pool
            .locked_collateral
            .checked_add(coverage_amount)
            .ok_or(Error::ArithmeticOverflow)?;
        pool.active_policies = pool
            .active_policies
            .checked_add(1)
            .ok_or(Error::ArithmeticOverflow)?;
        Self::save_pool(&env, &pool);

        let start_ts = env
            .ledger()
            .timestamp()
            .checked_add(config.lead_time_secs)
            .ok_or(Error::ArithmeticOverflow)?;
        let end_ts = start_ts
            .checked_add(duration_secs)
            .ok_or(Error::ArithmeticOverflow)?;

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

        PolicyCreated {
            policy_id,
            holder,
            coverage_amount,
            premium,
        }
        .publish(&env);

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
        if now < policy.start_ts {
            return Err(Error::PolicyNotStarted);
        }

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
        pool.locked_collateral = pool
            .locked_collateral
            .checked_sub(policy.payout)
            .ok_or(Error::ArithmeticOverflow)?;
        pool.active_policies = pool
            .active_policies
            .checked_sub(1)
            .ok_or(Error::ArithmeticOverflow)?;
        pool.pending_premiums = pool
            .pending_premiums
            .checked_sub(policy.premium)
            .ok_or(Error::ArithmeticOverflow)?;
        pool.total_liquidity = pool
            .total_liquidity
            .checked_add(policy.premium)
            .ok_or(Error::ArithmeticOverflow)?;
        policy.observed_value = Some(observed_value);

        if triggered {
            policy.status = PolicyStatus::PaidOut;
            pool.total_liquidity = pool
                .total_liquidity
                .checked_sub(policy.payout)
                .ok_or(Error::ArithmeticOverflow)?;
            pool.total_payouts = pool
                .total_payouts
                .checked_add(policy.payout)
                .ok_or(Error::ArithmeticOverflow)?;

            let token_client = token::Client::new(&env, &config.token);
            token_client.transfer(
                &env.current_contract_address(),
                &policy.holder,
                &policy.payout,
            );
        } else {
            policy.status = PolicyStatus::ExpiredNoClaim;
        }

        Self::save_policy(&env, &policy);
        Self::save_pool(&env, &pool);

        PolicyResolved {
            policy_id,
            observed_value,
            triggered,
        }
        .publish(&env);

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
        if env.storage().persistent().has(&key) {
            env.storage().persistent().extend_ttl(
                &key,
                PERSISTENT_LIFETIME_THRESHOLD,
                PERSISTENT_BUMP_AMOUNT,
            );
        }
        env.storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| Vec::new(&env))
    }

    /// Paginate active policies for off-chain keepers and pool monitors.
    pub fn get_active_policies(env: Env, start_id: u64, limit: u32) -> Vec<Policy> {
        let mut results = Vec::new(&env);
        let Ok(pool) = Self::load_pool(&env) else {
            return results;
        };

        let capped = limit.min(MAX_ACTIVE_PAGE_LIMIT);
        if capped == 0 || pool.total_policies == 0 {
            return results;
        }

        let mut id = start_id.max(1);
        while id <= pool.total_policies && results.len() < capped {
            if let Ok(policy) = Self::load_policy(&env, id) {
                if policy.status == PolicyStatus::Active {
                    results.push_back(policy);
                }
            }
            id += 1;
        }

        results
    }

    fn validate_threshold(trigger_type: TriggerType, threshold: i64) -> Result<(), Error> {
        let valid = match trigger_type {
            TriggerType::Drought => (100..=5_000).contains(&threshold),
            TriggerType::Flood => (2_000..=50_000).contains(&threshold),
            TriggerType::Heatwave => (2_500..=5_500).contains(&threshold),
        };
        if valid {
            Ok(())
        } else {
            Err(Error::InvalidThreshold)
        }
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
