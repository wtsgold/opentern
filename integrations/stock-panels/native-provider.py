"""Free, read-only A-share adapter for the legacy research engine.

Other markets use /global-research and the desktop engine. This adapter never
applies A-share settlement rules to US stocks or coins. No paid capability is
unlocked: only the datasets actually supplied below are registered.
"""
from __future__ import annotations

import json
import math
import os
import re
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

import polars as pl

from app.data_providers.base import ProviderRequestError

CN = ZoneInfo("Asia/Shanghai")
DATASETS = ("daily", "minute", "realtime", "depth5", "adj_factor")


def rpc(method: str, **args) -> dict:
    origin, token = os.getenv("WANTO_MARKET_ORIGIN", ""), os.getenv("WANTO_MARKET_TOKEN", "")
    if not re.fullmatch(r"http://127\.0\.0\.1:\d+", origin) or not token:
        raise ProviderRequestError("请从 wantotrading 桌面程序打开研究面板")
    request = Request(origin + "/wanto-market-data", data=json.dumps({"method": method, **args}).encode(),
                      headers={"Content-Type": "application/json", "x-wanto-market-token": token})
    try:
        with urlopen(request, timeout=70) as response:
            result = json.load(response)
    except HTTPError as exc:
        try:
            message = json.loads(exc.read(4096)).get("error", "行情数据源不可用")
        except (ValueError, AttributeError):
            message = "行情数据源不可用"
        raise ProviderRequestError(str(message)) from None
    except (URLError, TimeoutError, ValueError) as exc:
        raise ProviderRequestError("主程序行情连接失败，请稍后重试") from exc
    if not isinstance(result, dict):
        raise ProviderRequestError("行情数据格式错误")
    return result


def availability() -> tuple[bool, str]:
    return (True, "无需密钥；公开行情，覆盖范围见全市场研究") if os.getenv("WANTO_MARKET_TOKEN") else (False, "从桌面程序启动后可用")


def symbol(value: str) -> str:
    value = value.removeprefix("YAHOO:").replace(".SS", ".SH")
    if not re.fullmatch(r"\d{6}\.(SH|SZ|BJ)", value):
        raise ProviderRequestError("此 A 股研究引擎仅接收沪深北代码；美股与币种请使用全市场研究")
    return value


def day(ms: int) -> date:
    # Native daily bars/corporate actions encode the exchange date as UTC midnight.
    return datetime.fromtimestamp(ms / 1000, UTC).date()


def local(value: datetime | None) -> datetime | None:
    return value.astimezone(CN).replace(tzinfo=None) if value and value.tzinfo else value


@dataclass
class Config:
    name: str = "wantotrading"
    display_name: str = "wantotrading 内置公开行情"
    datasets: dict = field(default_factory=lambda: dict.fromkeys(DATASETS))
    path: None = None
    builtin: bool = True


class WantotradingProvider:
    name = "wantotrading"
    builtin = True

    def __init__(self):
        self.config = Config()

    def close(self):
        pass

    def test_dataset(self, dataset, symbols=None):
        codes = (symbols or ["600000.SH"])[:3]
        now = datetime.now(CN).replace(tzinfo=None)
        if dataset == "daily":
            data = self.get_daily(codes, now - timedelta(days=14), now)
        elif dataset == "minute":
            data = self.get_minute(codes, now - timedelta(days=3), now)
        elif dataset == "adj_factor":
            data = self.get_adj_factors(codes, now - timedelta(days=365), now)
        elif dataset == "realtime":
            data = pl.DataFrame(self.get_realtime_symbols(codes))
        elif dataset == "depth5":
            data = pl.DataFrame([{"symbol": s, **book} for s, book in self.get_depth_batch(codes).items()])
        else:
            raise ProviderRequestError("内置公开源未提供此数据集")
        preview = [{k: v.isoformat() if isinstance(v, (date, datetime)) else v for k, v in row.items()}
                   for row in data.head(3).to_dicts()]
        return {"provider": self.name, "dataset": dataset, "rows": data.height,
                "columns": data.columns, "preview": preview}

    def get_instruments(self, asset_type="stock") -> list[dict]:
        if asset_type != "stock":
            raise ProviderRequestError("内置完整目录目前覆盖 A 股；ETF 可在全市场研究直接输入代码")
        return [{"symbol": symbol(s["id"]), "name": s["description"], "code": symbol(s["id"]).split(".")[0],
                 "exchange": {"SH": "SSE", "SZ": "SZSE", "BJ": "BSE"}[symbol(s["id"]).split(".")[1]],
                 "asset_type": "stock", "source": self.name}
                for s in rpc("catalog", market="cn")["symbols"]]

    def _history(self, code, start, end, freq):
        code = symbol(code)
        start, end = local(start), local(end)
        now = datetime.now(CN).replace(tzinfo=None)
        if end and end < (start or datetime.min):
            raise ProviderRequestError("历史行情起止时间无效")
        if freq != "1D":
            limits = {"1m": 7, "2m": 60, "5m": 60, "15m": 60, "30m": 60, "1h": 730, "60m": 730}
            if freq not in limits:
                raise ProviderRequestError("公开分钟行情暂不支持该周期")
            if start and start < now - timedelta(days=limits[freq]):
                raise ProviderRequestError(f"该公开源的 {freq} 历史最多约 {limits[freq]} 天，不能完整回填此范围")
        count = 40000 if not start else min(40000, max(500, (now - start).days * (241 if freq != "1D" else 1) + 20))
        data = rpc("bars", symbol=code, tf=freq, count=count)
        if data.get("price_basis") != "split_adjusted" or data.get("volume_unit") != "shares":
            raise ProviderRequestError("股票价格或成交量口径不明确，已停止导入")
        actions = rpc("corporate", symbol=code)
        splits = [(day(t), float(r)) for t, r in actions["splits"]]
        if any(not math.isfinite(r) or r <= 0 for _, r in splits):
            raise ProviderRequestError("拆股数据无效")
        rows = []
        for bar in data["bars"]:
            at = datetime.fromtimestamp(bar["time"] / 1000, UTC)
            stamp = at.date() if freq == "1D" else at.astimezone(CN).replace(tzinfo=None)
            tradeday = stamp if isinstance(stamp, date) and not isinstance(stamp, datetime) else stamp.date()
            if start and (tradeday < start.date() if freq == "1D" else stamp < start):
                continue
            if end and (tradeday > end.date() if freq == "1D" else stamp > end):
                continue
            factor = math.prod(r for d, r in splits if d > tradeday)
            rows.append({"symbol": code, ("date" if freq == "1D" else "datetime"): stamp, **{k: bar[k] * factor for k in ("open", "high", "low", "close")},
                         "volume": bar["volume"] / factor / 100, "amount": None, "quote_ts": None})
        if not rows:
            raise ProviderRequestError("此代码与时间范围没有可用历史行情；未生成空白或模拟数据")
        return rows

    def get_daily(self, symbols, start_time, end_time, asset_type="stock", on_chunk_done=None):
        return self._batch(symbols, start_time, end_time, "1D", asset_type, on_chunk_done)

    def get_minute(self, symbols, start_time, end_time, asset_type="stock", freq="1m", on_chunk_done=None):
        return self._batch(symbols, start_time, end_time, freq, asset_type, on_chunk_done)

    def _batch(self, symbols, start, end, freq, asset_type, callback):
        if asset_type not in ("stock", "etf"):
            raise ProviderRequestError("该历史接口仅覆盖个股与 ETF；指数使用主图行情")
        rows = []
        for i, code in enumerate(symbols):
            rows.extend(self._history(code, start, end, freq))
            if callback:
                callback(i + 1, len(symbols))
        return pl.DataFrame(rows, schema_overrides={"amount": pl.Float64, "quote_ts": pl.Int64}) if rows else pl.DataFrame()

    def _quotes(self, symbols=None):
        args = {"market": "cn"}
        if symbols is not None:
            args["symbols"] = [symbol(s) for s in symbols]
        data = rpc("quotes", **args)
        if data.get("volume_unit") != "shares":
            raise ProviderRequestError("实时成交量单位不明确")
        return data["quotes"]

    def get_realtime(self):
        return self.get_realtime_symbols(None)

    def get_realtime_symbols(self, symbols, asset_type="stock"):
        return [{**{k: (v / 100 if k == "volume" and v is not None else v)
                 for k, v in row.items() if k not in ("asks", "bids", "volume_unit")}, "timestamp": row["quote_ts"]}
                for row in self._quotes(symbols)]

    def get_realtime_indices(self, symbols):
        return self.get_realtime_symbols(symbols)

    def get_depth_batch(self, symbols):
        return {r["symbol"]: {"bids": [[p, v / 100] for p, v in r["bids"]],
                              "asks": [[p, v / 100] for p, v in r["asks"]],
                              "bid_volumes": [v / 100 for _, v in r["bids"]],
                              "ask_volumes": [v / 100 for _, v in r["asks"]],
                              "quote_ts": r["quote_ts"], "timestamp": r["quote_ts"], "source": r["source"]} for r in self._quotes(symbols)}

    def get_adj_factors(self, symbols, start_time, end_time, asset_type="stock", on_chunk_done=None):
        rows = []
        for i, code in enumerate(symbols):
            code = symbol(code)
            actions = rpc("corporate", symbol=code)
            events = {}
            for t, ratio in actions["splits"]:
                events.setdefault(day(t), {"ratio": 1.0, "cash": 0.0})["ratio"] *= ratio
            for t, cash in actions["dividends"]:
                events.setdefault(day(t), {"ratio": 1.0, "cash": 0.0})["cash"] += cash
            selected = {d: v for d, v in events.items() if (not start_time or d >= local(start_time).date()) and (not end_time or d <= local(end_time).date())}
            if selected:
                history = self._history(code, datetime.combine(min(selected) - timedelta(days=40), datetime.min.time()), end_time, "1D")
                for d, event in sorted(selected.items()):
                    before = [r for r in history if r["date"] < d]
                    if not before:
                        raise ProviderRequestError("除权事件缺少真实前收盘价，无法推导复权因子")
                    previous = before[-1]["close"]
                    # Yahoo cash amounts are split adjusted, restore event-date units.
                    future = math.prod(r for t, r in actions["splits"] if day(t) > d)
                    cash = event["cash"] * future
                    post = previous / event["ratio"] - cash
                    if post <= 0 or not math.isfinite(post):
                        raise ProviderRequestError("除权参考价无效")
                    rows.append({"symbol": code, "trade_date": d, "ex_factor": previous / post})
            if on_chunk_done:
                on_chunk_done(i + 1, len(symbols))
        return pl.DataFrame(rows, schema={"symbol": pl.String, "trade_date": pl.Date, "ex_factor": pl.Float64})
