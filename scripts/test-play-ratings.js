// Play ratings + reviews import (lib/store-import.js) against a fake bucket in
// Google's file format: every month is read, one review arriving by API and by
// monthly file is stored once, and "no file yet" is recorded as such, not as 0.
//   node scripts/test-play-ratings.js
const assert = require("assert");
const path = require("path");
const root = path.join(__dirname, "..");
const metrics = {}, reviews = {};
const id = require.resolve(path.join(root, "lib/db.js"));
require.cache[id] = { id, filename: id, loaded: true, exports: { query: async (sql, p) => {
  if (/INSERT INTO store_daily/.test(sql)) metrics[`${p[0]}|${p[2]}`] = p[3];
  if (/INSERT INTO store_reviews/.test(sql)) reviews[`${p[0]}|${p[1]}`] = { rating: p[3], body: p[7] };
  return { rows: [] };
} } };
const P = "com.lalabuba.lalabuba";
const RHEAD = "Package Name,App Version Code,App Version Name,Reviewer Language,Device,Review Submit Date and Time,Review Submit Millis Since Epoch,Review Last Update Date and Time,Review Last Update Millis Since Epoch,Star Rating,Review Title,Review Text,Developer Reply Date and Time,Developer Reply Millis Since Epoch,Developer Reply Text,Review Link";
const link = "http://play.google.com/console/developers/1/app/2/user-feedback/review-details?reviewId=gp%3AAOq-1&corpus=PUBLIC_REVIEWS";
const FULL = {
  [`stats/ratings/ratings_${P}_202608_overview.csv`]: `Date,Package Name,Daily Average Rating,Total Average Rating\n2026-08-03,${P},4.00,4.00\n2026-08-04,${P},NA,4.00`,
  [`stats/ratings/ratings_${P}_202608_country.csv`]: "must not be read",
  [`stats/ratings/ratings_${P}_202612_overview.csv`]: `Date,Package Name,Daily Average Rating,Total Average Rating\n2026-12-02,${P},5.00,4.50`,
  [`reviews/reviews_${P}_202608.csv`]: `${RHEAD}\n${P},10090,1.0.20,de,x,2026-08-03T10:00:00Z,1785751200000,,,4,Schön,"Super, toll",,,,${link}\n${P},10090,1.0.20,de,x,2026-08-04T10:00:00Z,1785837600000,,,3,,,,,,`,
  [`stats/store_performance/store_performance_${P}_202612_traffic_source.csv`]: `Date,Package name,Traffic source,Search term,UTM source,UTM campaign,Store listing acquisitions,Store listing visitors,Store listing conversion rate\n2026-12-07,${P},Other,Other,Other,Other,2,3,0.6\n2026-12-07,${P},Google Play search,Other,print,qr,1,2,0.5`,
};
let files = FULL, listStatus = 200;
global.fetch = async (url) => {
  const u = new URL(url);
  if (u.hostname === "androidpublisher.googleapis.com" || /\/o$/.test(u.pathname)) {
    const pre = u.searchParams.get("prefix") || "";
    const body = { items: Object.keys(files).filter((n) => n.startsWith(pre)).map((name) => ({ name })) };
    return { status: listStatus, text: async () => JSON.stringify(body) };
  }
  const name = decodeURIComponent(u.pathname.split("/o/")[1]);
  return { status: files[name] ? 200 : 404, arrayBuffer: async () => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(files[name] || "", "utf16le")]) };
};
(async () => {
  const imp = require("../lib/store-import");
  let r = await imp._importPlayRatingReports("tok", "bucket");
  assert.deepStrictEqual(r.notes, []);
  assert.strictEqual(r.info, "ratings: 2 months, reviews: 1 months");
  assert.strictEqual(metrics["2026-08-03|rating_avg_total"], 4, "an old month is read");
  assert.strictEqual(metrics["2026-08-04|rating_avg_day"], undefined, "NA is not a rating");
  assert.strictEqual(metrics["2026-12-02|rating_avg_total"], 4.5);
  assert.deepStrictEqual(reviews["android|gp:AOq-1"], { rating: 4, body: "Super, toll" }, "keyed by the API's reviewId");
  assert.strictEqual(Object.keys(reviews).length, 2, "stars without text are kept too");
  await imp._importPlayRatingReports("tok", "bucket");
  assert.strictEqual(Object.keys(reviews).length, 2, "a second run adds nothing");
  await imp._importPlayStorePerformance("tok", "bucket");
  assert.strictEqual(metrics["2026-12-07|src:Other"], 2);
  assert.strictEqual(metrics["2026-12-07|cmp:print/qr"], 1);
  assert.strictEqual(metrics["2026-12-07|listing_visitors"], 5);
  const today = new Date().toISOString().slice(0, 10);
  files = {};
  r = await imp._importPlayRatingReports("tok", "bucket");
  assert.deepStrictEqual([r.notes, r.info], [[], "ratings: no Play report yet, reviews: no Play report yet"]);
  assert.strictEqual(metrics[`${today}|report_files:ratings`], 0);
  delete metrics[`${today}|report_files:ratings`]; listStatus = 403;
  r = await imp._importPlayRatingReports("tok", "bucket");
  assert.ok(r.notes.length === 2 && !r.info, "no access is an error, never 'no report yet'");
  assert.strictEqual(metrics[`${today}|report_files:ratings`], undefined);
  const { viewHelpers } = require("../lib/admin-stats-view");
  const V = viewHelpers();
  assert.ok(/no ratings report/.test(V.playRatingState({ reportFiles: { ratings: 0 }, reportsCheckedOn: "2026-12-20" }).long));
  assert.strictEqual(V.playRatingState({}).short, "ratings not read yet");
  assert.strictEqual(V.playRatingState({ reportFiles: { ratings: 2 } }).short, "count not public yet");
  console.log("play-ratings: all checks passed");
})().catch((e) => { console.error("FAIL", e.message); process.exit(1); });
