"use strict";

// 서울 열린데이터광장 실시간 지하철 도착 정보 공용 모듈
// - 90초 메모리 캐시, 장애 시 최대 30분 스테일 폴백
// - subway-live-M1/index.html 이 기대하는 평면 응답 형태로 정규화

const CACHE_TTL_MS = 90 * 1000;
const STALE_FALLBACK_TTL_MS = 1800 * 1000;
const UPSTREAM_TIMEOUT_MS = 8000;
const SAMPLE_KEY = "sample";
const SAMPLE_LIMIT = 5; // sample 키는 한 번에 최대 5건까지만 허용 (30건이면 ERROR-336)
const FULL_LIMIT = 30;

const cache = new Map(); // cacheKey -> { payload, updatedAt }
const pending = new Map(); // cacheKey -> Promise

function getKey() {
  const raw = (process.env.SEOUL_SUBWAY_KEY || "").trim();
  return raw || SAMPLE_KEY;
}

function toDisplayStation(station) {
  const s = String(station || "").trim();
  if (!s) return "";
  if (s === "서울역") return "서울역";
  if (s.endsWith("역")) return s.slice(0, -1);
  return s;
}

function toQueryStation(station) {
  const s = String(station || "").trim();
  if (!s) return "";
  return s.endsWith("역") ? s : `${s}역`;
}

// 서울 열린데이터광장은 '서울역'이 아니라 '서울'을 기대한다.
function toUpstreamStation(station) {
  return toDisplayStation(station).replace(/역$/, "");
}

function cleanTrainLineName(name) {
  return String(name || "")
    .replace(/\s*\((?:급행|특급|일반)\)\s*$/g, "")
    .trim();
}

function parseRemainingSeconds(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!text) return null;
  const n = Number.parseInt(text, 10);
  // barvlDt 가 0 이하이면 남은 초로 쓰지 않고 arvlMsg2("서울 도착", "전역 도착" 등)를 그대로 보여 준다.
  if (!Number.isFinite(n) || n <= 0) return null;
  return n;
}

function nextStopFromTrainLine(name) {
  const cleaned = cleanTrainLineName(name);
  const parts = cleaned.split("-");
  const tail = parts.length > 1 ? parts[parts.length - 1] : cleaned;
  return tail.replace(/방면$/, "").trim();
}

function readUpstream(payload) {
  if (!payload || typeof payload !== "object") {
    return {
      items: [],
      code: "BAD_RESPONSE",
      message: "서울 열린데이터광장 응답을 읽지 못했어요.",
    };
  }
  const items = Array.isArray(payload.realtimeArrivalList)
    ? payload.realtimeArrivalList
    : [];
  if (items.length > 0) {
    return { items, code: null, message: null };
  }
  const em = payload.errorMessage;
  if (em && typeof em === "object") {
    return {
      items: [],
      code: String(em.code || ""),
      message: String(em.message || ""),
    };
  }
  if (payload.code && payload.message) {
    return {
      items: [],
      code: String(payload.code),
      message: String(payload.message),
    };
  }
  if (Array.isArray(payload.realtimeArrivalList)) {
    return { items: [], code: "INFO-200", message: "해당하는 데이터가 없습니다." };
  }
  return {
    items: [],
    code: "BAD_RESPONSE",
    message: "서울 열린데이터광장 응답 형식이 예상과 달라요.",
  };
}

function buildGroups(items) {
  const groups = [];
  const index = new Map();

  for (const item of items) {
    if (!item || typeof item !== "object") continue;

    const lineId = String(item.subwayId || "").trim() || "etc";
    const direction = String(item.updnLine || "").trim();
    const trainLineName = cleanTrainLineName(item.trainLineNm);
    const nextStop = nextStopFromTrainLine(item.trainLineNm);
    const destination = String(item.bstatnNm || "").trim();
    const trainType = String(item.btrainSttus || "").trim() || "일반";
    const message = String(item.arvlMsg2 || item.arvlMsg3 || "").trim();
    const remainingSeconds = parseRemainingSeconds(item.barvlDt);
    const observedAt = item.recptnDt ? String(item.recptnDt).trim() : null;

    // 행선지가 달라도 같은 노선·방향·다음 역이면 한 방면 그룹으로 묶는다.
    const groupKey = [lineId, direction, nextStop].join("|");
    let group = index.get(groupKey);
    if (!group) {
      group = {
        line_id: lineId,
        direction,
        destination_and_next_stop: trainLineName,
        arrivals: [],
      };
      index.set(groupKey, group);
      groups.push(group);
    }

    group.arrivals.push({
      message,
      destination,
      train_type: trainType,
      remaining_seconds: remainingSeconds,
      observed_at: observedAt,
    });
  }

  // 서울 열린데이터광장이 도착 순서대로 주므로 그 순서를 그대로 유지한다.
  return groups;
}

function upstreamUrl(station, key) {
  const limit = key === SAMPLE_KEY ? SAMPLE_LIMIT : FULL_LIMIT;
  const upstreamStation = toUpstreamStation(station);
  return (
    "http://swopenapi.seoul.go.kr/api/subway/" +
    encodeURIComponent(key) +
    "/json/realtimeStationArrival/0/" +
    limit +
    "/" +
    encodeURIComponent(upstreamStation)
  );
}

async function fetchUpstreamJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    const text = await response.text();
    let payload;
    try {
      payload = JSON.parse(text);
    } catch (_err) {
      const err = new Error("서울 열린데이터광장이 JSON이 아닌 응답을 보냈어요.");
      err.code = "NON_JSON";
      throw err;
    }
    return { status: response.status, payload };
  } catch (error) {
    if (error && (error.name === "AbortError" || error.name === "TimeoutError")) {
      const err = new Error("응답 시간이 초과되었어요. 다시 시도해 주세요.");
      err.code = "TIMEOUT";
      throw err;
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function errorResult(key, upstream, httpStatus) {
  const detail = [upstream.code, upstream.message].filter(Boolean).join(": ");
  if (key === SAMPLE_KEY) {
    return {
      ok: false,
      status: 502,
      error:
        "sample 키로는 '서울' 역 등 일부 역만 조회돼요. Vercel 환경변수 SEOUL_SUBWAY_KEY에 서울 열린데이터광장 인증키를 넣으면 모든 역이 표시돼요.",
      detail: detail || `HTTP ${httpStatus}`,
    };
  }
  return {
    ok: false,
    status: 502,
    error: "도착 정보를 불러오지 못했어요.",
    detail: detail || `HTTP ${httpStatus}`,
  };
}

function applyLineFilter(result, line) {
  if (!line) return result;
  const filtered = (result.groups || []).filter(
    (g) => String(g.line_id) === String(line)
  );
  return {
    ...result,
    groups: filtered,
    availability: filtered.length ? result.availability : "unavailable",
  };
}

async function shapeAndCache(station, key, cacheKey) {
  const url = upstreamUrl(station, key);
  const { status: httpStatus, payload } = await fetchUpstreamJson(url);
  const upstream = readUpstream(payload);
  const groups = buildGroups(upstream.items);

  if (!groups.length) {
    if (upstream.code === "INFO-200") {
      return {
        ok: true,
        station,
        query_station: toQueryStation(station),
        availability: "unavailable",
        reason: upstream.message || "해당하는 데이터가 없습니다.",
        groups: [],
        fetched_at: new Date().toISOString(),
        source: "Seoul Open Data",
        cached: false,
      };
    }
    return errorResult(key, upstream, httpStatus);
  }

  const result = {
    ok: true,
    station,
    query_station: toQueryStation(station),
    availability: "available",
    reason: null,
    groups,
    fetched_at: new Date().toISOString(),
    source: "Seoul Open Data",
    cached: false,
  };

  cache.set(cacheKey, { payload: result, updatedAt: Date.now() });
  return result;
}

async function fetchStationArrivals(stationInput, options = {}) {
  const station = toDisplayStation(stationInput);
  const line = String(options.line || "").trim();
  const force =
    options.force === true || options.force === "1" || options.force === "true";

  if (!station) {
    return { ok: false, status: 400, error: "역 이름을 입력해 주세요." };
  }

  const key = getKey();
  const cacheKey = toUpstreamStation(station);
  const now = Date.now();
  const cached = cache.get(cacheKey);

  const fromCache = (payload) =>
    applyLineFilter(
      {
        ...payload,
        station,
        query_station: toQueryStation(station),
        cached: true,
      },
      line
    );

  if (!force && cached && now - cached.updatedAt < CACHE_TTL_MS) {
    return fromCache(cached.payload);
  }

  try {
    let promise = !force ? pending.get(cacheKey) : null;
    if (!promise) {
      promise = shapeAndCache(station, key, cacheKey);
      const tracked = promise;
      pending.set(cacheKey, tracked);
      tracked
        .finally(() => {
          if (pending.get(cacheKey) === tracked) pending.delete(cacheKey);
        })
        .catch(() => {});
    }

    const result = await promise;
    if (result.ok) {
      return applyLineFilter(result, line);
    }

    if (cached && Date.now() - cached.updatedAt < STALE_FALLBACK_TTL_MS) {
      return fromCache(cached.payload);
    }
    return result;
  } catch (error) {
    if (cached && Date.now() - cached.updatedAt < STALE_FALLBACK_TTL_MS) {
      return fromCache(cached.payload);
    }
    if (error && error.code === "TIMEOUT") {
      return { ok: false, status: 504, error: error.message };
    }
    return {
      ok: false,
      status: 502,
      error: "도착 정보를 불러오지 못했어요.",
      detail: error && error.message ? error.message : String(error),
    };
  }
}

module.exports = {
  fetchStationArrivals,
  toDisplayStation,
  toQueryStation,
  toUpstreamStation,
  buildGroups,
  readUpstream,
};
