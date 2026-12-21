"use strict";

const { fetchStationArrivals } = require("../lib/seoul");

const MAX_STATIONS = 5;

module.exports = async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ ok: false, error: "GET 요청만 지원해요." });
  }

  const rawStations = String((req.query && req.query.stations) || "").trim();
  const stations = rawStations
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, MAX_STATIONS);

  if (!stations.length) {
    res.setHeader("Cache-Control", "s-maxage=30, stale-while-revalidate=30");
    return res.status(200).json({ ok: true, stations: {} });
  }

  try {
    const settled = await Promise.all(
      stations.map(async (st) => {
        try {
          const result = await fetchStationArrivals(st);
          return { st, result };
        } catch (error) {
          return { st, result: { ok: false, error: String(error) } };
        }
      })
    );

    const results = {};
    for (const { st, result } of settled) {
      if (result && result.ok) {
        results[st] = {
          fetched_at: result.fetched_at,
          groups: result.groups || [],
        };
      }
    }

    res.setHeader("Cache-Control", "s-maxage=30, stale-while-revalidate=30");
    return res.status(200).json({ ok: true, stations: results });
  } catch (error) {
    res.setHeader("Cache-Control", "no-store");
    return res.status(500).json({
      ok: false,
      error: `오류가 발생했어요: ${error && error.message ? error.message : String(error)}`,
    });
  }
};
