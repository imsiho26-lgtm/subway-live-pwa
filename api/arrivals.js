"use strict";

const { fetchStationArrivals } = require("../lib/seoul");

module.exports = async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ ok: false, error: "GET 요청만 지원해요." });
  }

  const station = String((req.query && req.query.station) || "").trim();
  const line = String((req.query && req.query.line) || "").trim();
  const force =
    req.query && (req.query.force === "1" || req.query.force === "true");

  if (!station) {
    return res
      .status(400)
      .json({ ok: false, error: "역 이름을 입력해 주세요." });
  }

  try {
    const result = await fetchStationArrivals(station, { line, force });
    res.setHeader(
      "Cache-Control",
      force ? "no-store" : "s-maxage=30, stale-while-revalidate=30"
    );

    if (result.ok) {
      return res.status(200).json(result);
    }

    const body = { ok: false, error: result.error || "도착 정보를 불러오지 못했어요." };
    if (result.detail) body.detail = result.detail;
    return res.status(result.status || 502).json(body);
  } catch (error) {
    res.setHeader("Cache-Control", "no-store");
    return res.status(500).json({
      ok: false,
      error: `오류가 발생했어요: ${error && error.message ? error.message : String(error)}`,
    });
  }
};
