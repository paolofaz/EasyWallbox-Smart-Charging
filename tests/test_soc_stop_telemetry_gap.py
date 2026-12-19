"""Exercise the real refresh/idle paths without running Home Assistant."""
import importlib
from pathlib import Path
import sys
from types import ModuleType, SimpleNamespace
import unittest
from unittest.mock import Mock, patch


def load_controller():
    package = ModuleType("_gap_test")
    package.__path__ = [str(Path(__file__).resolve().parents[1] /
                            "custom_components" / "easywallbox_smart")]
    core = SimpleNamespace(HomeAssistant=object, callback=lambda fn: fn)
    event = SimpleNamespace(async_track_state_change_event=Mock(),
                            async_track_point_in_utc_time=Mock())
    with patch.dict(sys.modules, {
        package.__name__: package,
        "homeassistant.core": core,
        "homeassistant.helpers.event": event,
        "homeassistant.helpers.storage": SimpleNamespace(Store=Mock()),
    }):
        return importlib.import_module("_gap_test.controller")


mod = load_controller()


class TelemetryGap(unittest.TestCase):
    def setUp(self):
        car = {mod.CONF_CABLE: "car"}
        entry = Mock(entry_id="test", options={}, data={
            mod.CONF_BASE_KW: 4, mod.CONF_HOUSE_SOURCES: [],
            mod.CONF_VEHICLES: [car], mod.CONF_START_STOP: "start",
        })
        hass = Mock(config=Mock(time_zone="UTC", path=Mock(return_value=".")))
        c = self.c = mod.ChargingController(hass, entry, "test")
        c._trace_session = c._session_id = "session"
        c._online = c._last_cable = c.real_enabled = True
        c._connection = "car"
        c._owned_limit = 4
        c._soc_stop_done = c._standby_restore_due = True
        c._soc_stop_latch = {"vehicle": "car", "cable_marker": "before"}
        c._ble_online = Mock(return_value=True)
        c._wallbox_cable = Mock(side_effect=[None, True])
        c._reported_binary = Mock(return_value=False)
        c._continuity_marker = Mock(return_value="after")
        for name in ("_subscriptions", "_idle_guard_subscribe", "_house_subscribe",
                     "_status_acks", "_reschedule", "_record", "_recover_preplug_hold",
                     "_schedule_supply_restore", "_schedule_normal_on",
                     "_schedule_preplug_release", "_expire_restart_power"):
            setattr(c, name, Mock())
        self.snapshot = dict(car=car, charging=False, trusted=True, cable=True,
                             charge_state="Pause", ev_kw=.001, actual=4,
                             dpm_parked=True, dpm_normal=False, target_reached=True)
        c._snapshot = Mock(side_effect=self.snapshot_for_refresh)
        c.refresh()
        self.assertEqual(c._blocked, "session_continuity_unverified")
        self.assertFalse(c.real_enabled)

    def snapshot_for_refresh(self, now):
        self.c._facts = {"issues": []}
        self.c.charging_verified = self.snapshot["charging"]
        return self.snapshot

    def test_stop_reobserved_without_granting_control(self):
        c = self.c
        c.refresh()
        self.assertEqual(c.reason, "soc_stop_pause_reobserved")
        self.assertIn("sospeso", c.notice)
        self.assertFalse(c.real_enabled)
        self.assertEqual(c._blocked, "session_continuity_unverified")
        self.assertEqual(c._soc_stop_latch["cable_marker"], "before")
        self.assertTrue(c._standby_restore_due)
        c.entry.async_create_background_task.assert_not_called()

    def test_uncertain_or_conflicting_readings(self):
        for changes in (dict(trusted=False), dict(charging=None),
                        dict(charge_state="Vehicle ready"), dict(ev_kw=.03),
                        dict(dpm_parked=False), dict(actual=3.6)):
            with self.subTest(changes=changes):
                self.c._wallbox_cable = Mock(return_value=True)
                with patch.dict(self.snapshot, changes):
                    self.c.refresh()
                    self.assertEqual(self.c.reason, "session_continuity_unverified")
                    self.assertFalse(self.c.real_enabled)

    def test_start_stop_unknown(self):
        self.c._reported_binary.return_value = None
        self.c.refresh()
        self.assertEqual(self.c.reason, "session_continuity_unverified")

    def test_charging_with_disabled_dpm_does_not_rearm(self):
        self.snapshot.update(charging=True, ev_kw=3.6, charge_state="Charging")
        self.c.refresh()
        self.assertFalse(self.c.real_enabled)

    def test_live_session_still_recovers(self):
        c = self.c
        c._soc_stop_latch = None
        c._soc_stop_done = c._standby_restore_due = False
        self.snapshot.update(charging=True, ev_kw=3.6, charge_state="Charging",
                             dpm_normal=True, dpm_parked=False, target_reached=False)
        c._task = Mock()
        c._task.done.return_value = False
        c._valid_session_power = Mock(return_value=True)
        c.refresh()
        self.assertTrue(c.real_enabled)
        self.assertIsNone(c._blocked)

    def test_explicit_pause_prevents_rearm(self):
        self.c.explicit_pause = True
        self.snapshot.update(charging=True, ev_kw=3.6, charge_state="Charging",
                             dpm_normal=True, dpm_parked=False)
        self.c.refresh()
        self.assertFalse(self.c.real_enabled)

    def test_other_vehicle_stays_blocked(self):
        self.snapshot["car"] = {mod.CONF_CABLE: "other"}
        self.c.refresh()
        self.assertEqual(self.c._blocked, "vehicle_changed_without_unplug")
        self.assertFalse(self.c.real_enabled)

    def test_verified_unplug_still_retires_stop(self):
        c = self.c
        c.refresh()
        del c._wallbox_cable
        c._wallbox_flag = Mock(return_value=False)
        c._charge_state = Mock(return_value="Cable Unplugged")
        c._raw = Mock()
        now = mod.datetime.now(mod.timezone.utc)
        c._age = Mock(return_value=now)
        c._schedule_save = Mock()
        self.assertIsNone(c._wallbox_cable(now))
        self.assertIsNone(c._wallbox_cable(now + mod.timedelta(seconds=68)))
        self.assertIsNotNone(c._soc_stop_latch)
        end = now + mod.timedelta(seconds=69)
        cable = c._wallbox_cable(end)
        self.assertIs(cable, False)
        c._idle(end, True, cable)
        self.assertIsNone(c._soc_stop_latch)
        self.assertIsNone(c._blocked)
        self.assertTrue(c._standby_restore_due)
