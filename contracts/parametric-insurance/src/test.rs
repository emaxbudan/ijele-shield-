#![cfg(test)]

use super::*;
use soroban_sdk::testutils::{Address as _, Ledger};
use soroban_sdk::{token, Address, Env, Symbol};

fn setup_test(
    env: &Env,
) -> (
    ParametricInsuranceContractClient<'_>,
    Address,
    Address,
    token::Client<'_>,
    token::StellarAssetClient<'_>,
) {
    env.mock_all_auths();

    let token_admin = Address::generate(env);
    let sac = env.register_stellar_asset_contract_v2(token_admin);
    let token_id = sac.address();
    let token_client = token::Client::new(env, &token_id);
    let token_admin_client = token::StellarAssetClient::new(env, &token_id);

    let contract_id = env.register(ParametricInsuranceContract, ());
    let client = ParametricInsuranceContractClient::new(env, &contract_id);

    let admin = Address::generate(env);
    let oracle = Address::generate(env);
    client.initialize(&admin, &oracle, &token_id);

    (client, admin, oracle, token_client, token_admin_client)
}

#[test]
fn test_initialize_and_duplicate_rejected() {
    let env = Env::default();
    let (client, admin, oracle, token_client, _) = setup_test(&env);

    let cfg = client.get_config();
    assert_eq!(cfg.admin, admin);
    assert_eq!(cfg.oracle, oracle);
    assert_eq!(cfg.token, token_client.address);

    let res = client.try_initialize(&admin, &oracle, &token_client.address);
    assert_eq!(res, Err(Ok(Error::AlreadyInitialized)));
}

#[test]
fn test_lp_deposit_withdraw_and_collateral_guard() {
    let env = Env::default();
    let (client, _, _, token_client, token_admin) = setup_test(&env);

    let lp1 = Address::generate(&env);
    let farmer = Address::generate(&env);
    token_admin.mint(&lp1, &10_000);
    token_admin.mint(&farmer, &5_000);

    let shares1 = client.deposit_liquidity(&lp1, &10_000);
    assert_eq!(shares1, 10_000);
    assert_eq!(client.get_lp_shares(&lp1), 10_000);
    assert_eq!(token_client.balance(&lp1), 0);

    // Farmer buys a policy with 8_000 coverage (locks 8_000 collateral)
    let policy_id = client.purchase_policy(
        &farmer,
        &Symbol::new(&env, "LAGOS"),
        &65244,
        &33792,
        &TriggerType::Flood,
        &5000, // 50.00 mm
        &8_000,
        &604_800, // 7 days -> 600 + 50 = 650 bps -> 520 premium
    );
    assert_eq!(policy_id, 1);

    let pool = client.get_pool_state();
    assert_eq!(pool.total_liquidity, 10_000);
    assert_eq!(pool.pending_premiums, 827);
    assert_eq!(pool.locked_collateral, 8_000);
    assert_eq!(pool.active_policies, 1);

    // Attempting to withdraw all 10_000 shares exceeds unlocked liquidity (2_000)
    let bad_withdraw = client.try_withdraw_liquidity(&lp1, &10_000);
    assert_eq!(bad_withdraw, Err(Ok(Error::InsufficientUnlockedLiquidity)));

    // Withdrawing 2_000 shares (2_000) succeeds while pending_premiums remains isolated
    let withdrawn = client.withdraw_liquidity(&lp1, &2_000);
    assert_eq!(withdrawn, 2_000);
    assert_eq!(client.get_lp_shares(&lp1), 8_000);
    assert_eq!(token_client.balance(&lp1), 2_000);
}

#[test]
fn test_proportional_second_lp_after_premium_accrual() {
    let env = Env::default();
    let (client, _, _, _, token_admin) = setup_test(&env);

    let lp1 = Address::generate(&env);
    let lp2 = Address::generate(&env);
    let farmer = Address::generate(&env);
    token_admin.mint(&lp1, &10_000);
    token_admin.mint(&lp2, &10_500);
    token_admin.mint(&farmer, &5_000);

    client.deposit_liquidity(&lp1, &10_000);

    env.ledger().with_mut(|li| {
        li.timestamp = 100_000;
    });

    // Threshold 15_000 has 0 risk surcharge -> 650 bps -> 650 premium
    let policy_id = client.purchase_policy(
        &farmer,
        &Symbol::new(&env, "KANO"),
        &120022,
        &85920,
        &TriggerType::Flood,
        &15_000,
        &10_000,
        &604_800,
    );

    // Pending premium is isolated until resolution
    assert_eq!(client.get_pool_state().total_liquidity, 10_000);
    assert_eq!(client.get_pool_state().pending_premiums, 650);

    // Expire unclaimed so 650 premium accrues into total_liquidity (10_650 for 10_000 shares)
    env.ledger().with_mut(|li| {
        li.timestamp = 100_000 + 604_800;
    });
    assert_eq!(
        client.resolve_policy(&policy_id, &3_000),
        PolicyStatus::ExpiredNoClaim
    );

    // Second LP deposits 5_325 -> should mint 5_000 shares (1:1.065 ratio)
    let shares2 = client.deposit_liquidity(&lp2, &5_325);
    assert_eq!(shares2, 5_000);
    assert_eq!(client.get_pool_state().total_shares, 15_000);
}

#[test]
fn test_solvency_rejection_when_coverage_exceeds_unlocked() {
    let env = Env::default();
    let (client, _, _, _, token_admin) = setup_test(&env);

    let lp = Address::generate(&env);
    let farmer = Address::generate(&env);
    token_admin.mint(&lp, &5_000);
    token_admin.mint(&farmer, &5_000);

    client.deposit_liquidity(&lp, &5_000);

    let res = client.try_purchase_policy(
        &farmer,
        &Symbol::new(&env, "ACCRA"),
        &56037,
        &-1870,
        &TriggerType::Heatwave,
        &3800,
        &5_001,
        &604_800,
    );
    assert_eq!(res, Err(Ok(Error::InsufficientUnlockedLiquidity)));
}

#[test]
fn test_flood_and_heatwave_immediate_payout() {
    let env = Env::default();
    let (client, _, _, token_client, token_admin) = setup_test(&env);

    let lp = Address::generate(&env);
    let farmer = Address::generate(&env);
    token_admin.mint(&lp, &20_000);
    token_admin.mint(&farmer, &5_000);

    client.deposit_liquidity(&lp, &20_000);

    let policy_id = client.purchase_policy(
        &farmer,
        &Symbol::new(&env, "NAIROBI"),
        &-12921,
        &368219,
        &TriggerType::Heatwave,
        &3800, // 38.00 C
        &5_000,
        &604_800,
    );

    let balance_after_premium = token_client.balance(&farmer);

    // Observed 39.50 C (3950) > 3800 -> immediate payout without waiting for end_ts
    let status = client.resolve_policy(&policy_id, &3950);
    assert_eq!(status, PolicyStatus::PaidOut);
    assert_eq!(token_client.balance(&farmer), balance_after_premium + 5_000);

    let policy = client.get_policy(&policy_id);
    assert_eq!(policy.status, PolicyStatus::PaidOut);
    assert_eq!(policy.observed_value, Some(3950));

    let pool = client.get_pool_state();
    assert_eq!(pool.locked_collateral, 0);
    assert_eq!(pool.active_policies, 0);
    assert_eq!(pool.total_payouts, 5_000);
}

#[test]
fn test_drought_requires_window_end_then_pays_out() {
    let env = Env::default();
    let (client, _, _, token_client, token_admin) = setup_test(&env);

    let lp = Address::generate(&env);
    let farmer = Address::generate(&env);
    token_admin.mint(&lp, &20_000);
    token_admin.mint(&farmer, &5_000);

    client.deposit_liquidity(&lp, &20_000);

    env.ledger().with_mut(|li| {
        li.timestamp = 1_000_000;
    });

    let policy_id = client.purchase_policy(
        &farmer,
        &Symbol::new(&env, "KANO"),
        &120022,
        &85920,
        &TriggerType::Drought,
        &1500, // < 15.00 mm triggers drought payout
        &5_000,
        &604_800,
    );

    // Early resolution before end_ts must fail for Drought
    let early = client.try_resolve_policy(&policy_id, &200);
    assert_eq!(early, Err(Ok(Error::PolicyWindowNotEnded)));

    // Advance past end_ts
    env.ledger().with_mut(|li| {
        li.timestamp = 1_000_000 + 604_800;
    });

    let bal_before = token_client.balance(&farmer);
    let status = client.resolve_policy(&policy_id, &450); // 4.50 mm < 15.00 mm
    assert_eq!(status, PolicyStatus::PaidOut);
    assert_eq!(token_client.balance(&farmer), bal_before + 5_000);
}

#[test]
fn test_expired_no_claim_releases_collateral_to_lps() {
    let env = Env::default();
    let (client, _, _, token_client, token_admin) = setup_test(&env);

    let lp = Address::generate(&env);
    let farmer = Address::generate(&env);
    token_admin.mint(&lp, &10_000);
    token_admin.mint(&farmer, &5_000);

    client.deposit_liquidity(&lp, &10_000);

    env.ledger().with_mut(|li| {
        li.timestamp = 500_000;
    });

    let policy_id = client.purchase_policy(
        &farmer,
        &Symbol::new(&env, "LUSAKA"),
        &-153875,
        &283228,
        &TriggerType::Flood,
        &8000,
        &10_000,
        &604_800, // 650 premium
    );

    // Non-breach before end_ts must fail
    assert_eq!(
        client.try_resolve_policy(&policy_id, &3000),
        Err(Ok(Error::PolicyWindowNotEnded))
    );

    env.ledger().with_mut(|li| {
        li.timestamp = 500_000 + 604_800;
    });

    let status = client.resolve_policy(&policy_id, &3000);
    assert_eq!(status, PolicyStatus::ExpiredNoClaim);

    let pool = client.get_pool_state();
    assert_eq!(pool.locked_collateral, 0);
    assert_eq!(pool.pending_premiums, 0);
    assert_eq!(pool.total_liquidity, 10_919);

    // LP withdraws all shares and earns the 919 premium
    let withdrawn = client.withdraw_liquidity(&lp, &10_000);
    assert_eq!(withdrawn, 10_919);
    assert_eq!(token_client.balance(&lp), 10_919);
}

#[test]
fn test_unauthorized_oracle_and_admin_rejected() {
    let env = Env::default();
    let token_admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(token_admin);
    let token_id = sac.address();
    let token_admin_client = token::StellarAssetClient::new(&env, &token_id);

    let contract_id = env.register(ParametricInsuranceContract, ());
    let client = ParametricInsuranceContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let oracle = Address::generate(&env);
    let attacker = Address::generate(&env);

    client.initialize(&admin, &oracle, &token_id);

    // Without mock_all_auths, unauthorized set_oracle must fail
    let res = client.try_set_oracle(&attacker);
    assert!(res.is_err());

    // Mint and test with mocked auths for lp & farmer, then verify user policies list
    env.mock_all_auths();
    let farmer = Address::generate(&env);
    let lp = Address::generate(&env);
    token_admin_client.mint(&lp, &10_000);
    token_admin_client.mint(&farmer, &2_000);

    client.deposit_liquidity(&lp, &10_000);
    let pid = client.purchase_policy(
        &farmer,
        &Symbol::new(&env, "LAGOS"),
        &65244,
        &33792,
        &TriggerType::Flood,
        &5000,
        &1_000,
        &604_800,
    );

    let user_policies = client.get_user_policies(&farmer);
    assert_eq!(user_policies.len(), 1);
    assert_eq!(user_policies.get(0), Some(pid));
}

#[test]
fn test_invalid_coordinates_and_thresholds_rejected() {
    let env = Env::default();
    let (client, _, _, _, token_admin) = setup_test(&env);

    let lp = Address::generate(&env);
    let farmer = Address::generate(&env);
    token_admin.mint(&lp, &20_000);
    token_admin.mint(&farmer, &5_000);
    client.deposit_liquidity(&lp, &20_000);

    // Invalid latitude > 90 deg
    let bad_lat = client.try_purchase_policy(
        &farmer,
        &Symbol::new(&env, "LAGOS"),
        &900_001,
        &33792,
        &TriggerType::Flood,
        &5_000,
        &1_000,
        &604_800,
    );
    assert_eq!(bad_lat, Err(Ok(Error::InvalidCoordinates)));

    // Invalid Heatwave threshold (-100 C)
    let bad_thresh = client.try_purchase_policy(
        &farmer,
        &Symbol::new(&env, "LAGOS"),
        &65244,
        &33792,
        &TriggerType::Heatwave,
        &-10_000,
        &1_000,
        &604_800,
    );
    assert_eq!(bad_thresh, Err(Ok(Error::InvalidThreshold)));
}

#[test]
fn test_pause_lead_time_and_admin_controls() {
    let env = Env::default();
    let (client, _, _, _, token_admin) = setup_test(&env);

    let lp = Address::generate(&env);
    let farmer = Address::generate(&env);
    let new_admin = Address::generate(&env);
    token_admin.mint(&lp, &20_000);
    token_admin.mint(&farmer, &5_000);

    client.set_paused(&true);
    assert_eq!(
        client.try_deposit_liquidity(&lp, &10_000),
        Err(Ok(Error::ContractPaused))
    );

    client.set_paused(&false);
    client.deposit_liquidity(&lp, &10_000);
    client.set_lead_time(&3_600);

    env.ledger().with_mut(|li| {
        li.timestamp = 1_000_000;
    });

    let pid = client.purchase_policy(
        &farmer,
        &Symbol::new(&env, "LAGOS"),
        &65244,
        &33792,
        &TriggerType::Flood,
        &5_000,
        &2_000,
        &604_800,
    );

    // Cannot resolve before start_ts (1_000_000 + 3_600)
    assert_eq!(
        client.try_resolve_policy(&pid, &8_000),
        Err(Ok(Error::PolicyNotStarted))
    );

    // Pause blocks new purchases but still allows withdrawals & resolution
    client.set_paused(&true);
    assert_eq!(
        client.try_purchase_policy(
            &farmer,
            &Symbol::new(&env, "LAGOS"),
            &65244,
            &33792,
            &TriggerType::Flood,
            &5_000,
            &1_000,
            &604_800,
        ),
        Err(Ok(Error::ContractPaused))
    );

    env.ledger().with_mut(|li| {
        li.timestamp = 1_003_600;
    });
    assert_eq!(client.resolve_policy(&pid, &8_000), PolicyStatus::PaidOut);

    client.set_admin(&new_admin);
    assert_eq!(client.get_config().admin, new_admin);
}

#[test]
fn test_get_active_policies_pagination() {
    let env = Env::default();
    let (client, _, _, _, token_admin) = setup_test(&env);

    let lp = Address::generate(&env);
    let farmer = Address::generate(&env);
    token_admin.mint(&lp, &50_000);
    token_admin.mint(&farmer, &10_000);
    client.deposit_liquidity(&lp, &50_000);

    for _ in 0..3 {
        client.purchase_policy(
            &farmer,
            &Symbol::new(&env, "NAIROBI"),
            &-12921,
            &368219,
            &TriggerType::Heatwave,
            &3_800,
            &2_000,
            &604_800,
        );
    }

    // Resolve policy #2
    assert_eq!(client.resolve_policy(&2, &4_000), PolicyStatus::PaidOut);

    let active = client.get_active_policies(&1, &10);
    assert_eq!(active.len(), 2);
    assert_eq!(active.get(0).unwrap().id, 1);
    assert_eq!(active.get(1).unwrap().id, 3);
}
