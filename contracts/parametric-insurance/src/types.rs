use soroban_sdk::{contracterror, contracttype, Address, Symbol};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    Unauthorized = 3,
    InvalidAmount = 4,
    InvalidDuration = 5,
    InsufficientUnlockedLiquidity = 6,
    InsufficientShares = 7,
    PolicyNotFound = 8,
    PolicyNotActive = 9,
    PolicyWindowNotEnded = 10,
    InvalidCoordinates = 11,
    InvalidThreshold = 12,
    ContractPaused = 13,
    PolicyNotStarted = 14,
    ArithmeticOverflow = 15,
}

/// Weather trigger type.
/// Values are scaled x100 (`i64`):
/// - Drought / Flood: precipitation in hundredths of a mm (e.g., 1500 = 15.00 mm)
/// - Heatwave: temperature in hundredths of °C (e.g., 3800 = 38.00 °C)
#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum TriggerType {
    Drought,
    Flood,
    Heatwave,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum PolicyStatus {
    Active,
    PaidOut,
    ExpiredNoClaim,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Policy {
    pub id: u64,
    pub holder: Address,
    pub region_code: Symbol,
    pub latitude_e4: i32,
    pub longitude_e4: i32,
    pub trigger_type: TriggerType,
    pub threshold: i64,
    pub premium: i128,
    pub payout: i128,
    pub start_ts: u64,
    pub end_ts: u64,
    pub status: PolicyStatus,
    pub observed_value: Option<i64>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PoolState {
    pub total_liquidity: i128,
    pub locked_collateral: i128,
    pub total_shares: i128,
    pub active_policies: u32,
    pub total_policies: u64,
    pub total_payouts: i128,
    pub total_premiums: i128,
    pub pending_premiums: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ContractConfig {
    pub admin: Address,
    pub oracle: Address,
    pub token: Address,
    pub paused: bool,
    pub lead_time_secs: u64,
}

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Config,
    PoolState,
    LpShares(Address),
    Policy(u64),
    UserPolicies(Address),
}
