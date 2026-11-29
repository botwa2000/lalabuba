#!/usr/bin/env python3
"""App Store territory availability (ASC API, appAvailabilities v2).

    MODE=status                 list every territory and whether the app is sold there
    MODE=remove TERRITORIES=CHN take those territories off sale, then verify

Runs on Codemagic (workflow `appstore-availability`, ASC key from the `Bonistock
ASC` integration). Mainland China (CHN) is excluded since 2026-11-29: China's
generative-AI (AIGC) rules need a filing the app does not have (deadline
2027-01-31). Availability is app-wide and independent of any version in review.
"""
import os, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from asc_submit_review import APP_ID, call  # same JWT + HTTP helper

API2 = "https://api.appstoreconnect.apple.com/v2"


def territories():
    av = call("GET", f"/apps/{APP_ID}/appAvailabilityV2")["data"]
    out, url = [], f"{API2}/appAvailabilities/{av['id']}/territoryAvailabilities?include=territory&limit=200"
    while url:
        page = call("GET", url)
        for t in page["data"]:
            out.append({"id": t["id"], "territory": t["relationships"]["territory"]["data"]["id"],
                        "available": t["attributes"].get("available"),
                        "contentStatuses": t["attributes"].get("contentStatuses")})
        url = page.get("links", {}).get("next")
    return av, out


def main():
    mode = (sys.argv[1] if len(sys.argv) > 1 else os.environ.get("MODE", "status")).lower()
    want = [x.strip().upper() for x in os.environ.get("TERRITORIES", "CHN").split(",") if x.strip()]
    av, ts = territories()
    on = [t["territory"] for t in ts if t["available"]]
    print(f"availability {av['id']}: {len(on)} of {len(ts)} territories on sale"
          f" (availableInNewTerritories={av['attributes'].get('availableInNewTerritories')})")
    for code in want:
        t = next((x for x in ts if x["territory"] == code), None)
        print(f"  {code}: {'not listed' if not t else ('ON SALE' if t['available'] else 'off sale')}"
              f"{'' if not t else ' ' + str(t['contentStatuses'])}")
    if mode == "status":
        return
    if mode != "remove":
        raise SystemExit(f"unknown MODE {mode}")
    for code in want:
        t = next((x for x in ts if x["territory"] == code), None)
        if not t:
            raise SystemExit(f"{code}: no territory availability record")
        if not t["available"]:
            print(f"{code}: already off sale")
            continue
        call("PATCH", f"/territoryAvailabilities/{t['id']}",
             {"data": {"type": "territoryAvailabilities", "id": t["id"], "attributes": {"available": False}}})
        print(f"{code}: set off sale")
    _, ts = territories()
    bad = [c for c in want if next((x for x in ts if x["territory"] == c), {}).get("available")]
    on = [t["territory"] for t in ts if t["available"]]
    print(f"verify: {len(on)} territories on sale; " + ("FAILED, still on sale: " + ",".join(bad) if bad else
          f"{','.join(want)} off sale — OK"))
    if bad:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
