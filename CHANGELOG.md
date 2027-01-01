# Changelog

## 1.0.6

- The open history card reloads its current page when a session is archived or history is pruned. It also reloads on reconnect. The event carries only the entry ID and triggers no BLE reads.
- Delayed start notices distinguish insufficient data, a compatible schedule, less than 30 minutes of estimated slack and a possible late finish under recent household loads. The selected start time stays unchanged.
- At the SOC target, the status now distinguishes ongoing charging, uncertain readings and a confirmed stop. A conflicting Charging flag and EV meter reading no longer produce an immediate “Completata” status. Existing warnings about a retained limit remain visible.

## 1.0.5

- Protect scheduled charging when the departure margin is unavailable or within the 45-minute guard. Skip discretionary reductions, recheck before dispatch and restore a limiting cap when useful. Preserve unscheduled guest behavior.
- Require Charge Enabled ON, Automatic mode, no explicit pause and no pending command before recovering automatic control of an ongoing charge after telemetry loss.
- Report a verified electrical pause following a confirmed SOC stop while retaining the cable-continuity interlock. Preserve the 69-second physical unplug check and standby safeguards.

## 1.0.4

- Retire the previous SOC stop after verified unplug without requiring duplicate identical HA events. Recover a stale stop during verified charging only with matching archive and cable evidence.

## 1.0.3

- Reinitialize the stabilizer on an explicit return from Manual to Automatic while preserving the physical session, counters and safety checks.

## 1.0.2

- Accept float32 rounding of the 1.4 kW minimum limit readback within 0.000001 kW.

## 1.0.1

- Explicit constant imports and stable runtime log labels.
- 90-day retention for diagnostic JSONL only; session history unchanged.

## 1.0.0

- First stable release. See the existing GitHub release notes.
