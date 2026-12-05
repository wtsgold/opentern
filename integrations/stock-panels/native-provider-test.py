from datetime import UTC, date, datetime, timedelta

import pytest

from app.data_providers.base import ProviderRequestError
from app.plugins.wantotrading import provider as p


def ms(value):
    return int(datetime.fromisoformat(value).replace(tzinfo=UTC).timestamp() * 1000)


def test_raw_prices_split_volume_and_missing_source_timestamp(monkeypatch):
    def rpc(method, **_):
        if method == "corporate":
            return {"splits": [[ms("2026-01-05"), 2]], "dividends": []}
        return {"price_basis": "split_adjusted", "volume_unit": "shares", "bars": [
            {"time": ms("2026-01-02"), "open": 10, "high": 12, "low": 9, "close": 11, "volume": 20000}]}
    monkeypatch.setattr(p, "rpc", rpc)
    rows = p.WantotradingProvider().get_daily(["600000.SH"], None, None).to_dicts()
    assert rows[0]["open"] == 20
    assert rows[0]["volume"] == 100  # 20k adjusted shares / split / 100 shares per lot
    assert rows[0]["date"] == date(2026, 1, 2)
    assert rows[0]["quote_ts"] is None
    assert rows[0]["amount"] is None


def test_minute_is_beijing_wallclock_and_history_limit_is_explicit(monkeypatch):
    now = datetime.now(UTC).replace(second=0, microsecond=0)
    monkeypatch.setattr(p, "rpc", lambda method, **_: {"splits": [], "dividends": []} if method == "corporate" else {
        "price_basis": "split_adjusted", "volume_unit": "shares", "bars": [
            {"time": int(now.timestamp() * 1000), "open": 10, "high": 11, "low": 9, "close": 10, "volume": 12345}]})
    provider = p.WantotradingProvider()
    row = provider.get_minute(["000001.SZ"], None, None).to_dicts()[0]
    assert row["datetime"] == now.astimezone(p.CN).replace(tzinfo=None)
    assert row["volume"] == 123.45
    with pytest.raises(ProviderRequestError, match="7 天"):
        provider.get_minute(["000001.SZ"], now - timedelta(days=8), None)


def test_quotes_preserve_source_time_decimal_change_and_depth_units(monkeypatch):
    monkeypatch.setattr(p, "rpc", lambda *a, **k: {"volume_unit": "shares", "quotes": [{
        "symbol": "600000.SH", "volume": 12345, "change_pct": .05, "quote_ts": ms("2026-01-02"),
        "bids": [[10, 150]], "asks": [[11, 250]], "source": "fixture"}]})
    provider = p.WantotradingProvider()
    q = provider.get_realtime_symbols(["600000.SH"])[0]
    assert q["volume"] == 123.45 and q["change_pct"] == .05
    assert q["quote_ts"] == ms("2026-01-02")
    assert provider.get_depth_batch(["600000.SH"])["600000.SH"]["bids"] == [[10, 1.5]]
    assert provider.get_depth_batch(["600000.SH"])["600000.SH"]["ask_volumes"] == [2.5]
    assert provider.get_depth_batch(["600000.SH"])["600000.SH"]["timestamp"] == ms("2026-01-02")


def test_adjustment_factor_uses_event_reference_price(monkeypatch):
    monkeypatch.setattr(p, "rpc", lambda *a, **k: {"splits": [[ms("2026-01-05"), 2]], "dividends": [[ms("2026-01-05"), 1]]})
    provider = p.WantotradingProvider()
    monkeypatch.setattr(provider, "_history", lambda *a: [{"date": date(2026, 1, 2), "close": 20}])
    factor = provider.get_adj_factors(["600000.SH"], None, None).to_dicts()[0]
    assert factor["ex_factor"] == pytest.approx(20 / 9)


def test_failures_and_wrong_market_never_become_empty_success(monkeypatch):
    def fail(*a, **k):
        raise ProviderRequestError("source offline")
    monkeypatch.setattr(p, "rpc", fail)
    with pytest.raises(ProviderRequestError, match="source offline"):
        p.WantotradingProvider().get_daily(["600000.SH"], None, None)
    for code in ["NASDAQ:AAPL", "BINANCE:BTCUSDT", "600000.SH,sh000001"]:
        with pytest.raises(ProviderRequestError):
            p.symbol(code)
    assert "financial" not in p.Config().datasets
    assert "full_minute" not in p.Config().datasets


def test_complete_directory_preserves_chinese_name(monkeypatch):
    monkeypatch.setattr(p, "rpc", lambda *a, **k: {"symbols": [{"id": "YAHOO:600519.SS", "description": "贵州茅台"}]})
    row = p.WantotradingProvider().get_instruments()[0]
    assert row["symbol"] == "600519.SH" and row["name"] == "贵州茅台"


def test_default_native_source_preserves_explicit_user_selection(monkeypatch):
    from app.services import preferences
    monkeypatch.setenv("WANTO_MARKET_TOKEN", "test-only")
    monkeypatch.setattr(preferences, "load", lambda: {})
    assert preferences.configured_daily_data_provider() == "wantotrading"
    monkeypatch.setattr(preferences, "load", lambda: {"daily_data_provider": "fuyao"})
    assert preferences.configured_daily_data_provider() == "fuyao"


def test_settings_test_button_uses_real_provider_contract(monkeypatch):
    monkeypatch.setattr(p, "rpc", lambda *a, **k: {"volume_unit": "shares", "quotes": [{
        "symbol": "600000.SH", "volume": 12345, "change_pct": .05, "quote_ts": ms("2026-01-02"),
        "bids": [[10, 150]], "asks": [[11, 250]], "source": "fixture"}]})
    provider = p.WantotradingProvider()
    result = provider.test_dataset("realtime", ["600000.SH"])
    assert result["rows"] == 1 and result["preview"][0]["volume"] == 123.45
    with pytest.raises(ProviderRequestError):
        provider.test_dataset("financial")
