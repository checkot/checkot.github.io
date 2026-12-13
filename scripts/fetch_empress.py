import datetime, os, json, pathlib, re, sys, time, traceback
from playwright.sync_api import sync_playwright, TimeoutError as PWTimeout

ACCOUNTS = json.loads(os.environ["EMPRESS_ACCOUNTS"])
BASE = "https://empress.renata-ltd.com/"
REPORT = BASE + "Extension/MonthlyWorkLogReport"
OUT = pathlib.Path("raw"); OUT.mkdir(exist_ok=True)

# অ্যাকাউন্টের JSON-এ "facility" না থাকলে এটাই ব্যবহার হবে
DEFAULT_FACILITY = "Rajendrapur Potent Product Facility"
MAX_ATTEMPTS = 3            # নেটওয়ার্ক/টাইমআউট সমস্যায় সর্বোচ্চ ৩ বার চেষ্টা
DOWNLOAD_TIMEOUT = 300_000  # ফিল্টারের পর ১-২ মিনিট লাগার কথা, ৫ মিনিটই যথেষ্ট
STEP_TIMEOUT = 45_000


class LoginError(Exception):
    """পাসওয়ার্ড ভুল হলে এই এরর। এতে আর রিট্রাই করা হবে না (অ্যাকাউন্ট লক এড়াতে)।"""


def shot(page, name):
    try:
        page.screenshot(path=f"raw/{name}.png", full_page=True)
    except Exception as e:
        print("screenshot failed:", e)


def login(page, acc):
    page.goto(BASE, wait_until="domcontentloaded")
    pass_input = page.locator('input[type="password"]').first
    pass_input.wait_for(state="visible", timeout=STEP_TIMEOUT)
    page.locator('input[type="text"]').first.fill(acc["user"])
    pass_input.fill(acc["pass"])
    pass_input.press("Enter")
    # লগইন সফল হলে পাসওয়ার্ড বক্সটা আর থাকে না
    try:
        pass_input.wait_for(state="hidden", timeout=STEP_TIMEOUT)
    except PWTimeout:
        raise LoginError("লগইন হয়নি। ইউজার/পাসওয়ার্ড চেক করুন।")


EN_MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


def select_this_month(page):
    """Click 'This month' Period preset so Empress exports from day 01 (never a rolling 7-day window)."""
    bd_now = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=6)))
    mon_short = EN_MONTHS_SHORT[bd_now.month - 1]
    y = bd_now.year
    m2 = f"{bd_now.month:02d}"
    start_patterns = [
        f"01 {mon_short} {y}".lower(),
        f"01-{mon_short}-{y}".lower(),
        f"{y}-{m2}-01",
        f"01/{m2}/{y}",
    ]

    try:
        before_vals = page.eval_on_selector_all("input", "els => els.map(e => (e.value || '').trim()).filter(Boolean)")
        print("   Period inputs before 'This month':", [v for v in before_vals if re.search(r"20\d\d", v)][:4])
    except Exception:
        pass

    clicked = False
    for loc in (
        page.get_by_role("button", name=re.compile(r"^\s*This month\s*$", re.I)).first,
        page.get_by_text(re.compile(r"^\s*This month\s*$", re.I)).first,
    ):
        try:
            loc.wait_for(state="visible", timeout=8_000)
            loc.click()
            clicked = True
            break
        except Exception:
            continue

    if not clicked:
        print("   warning: 'This month' preset button not found; keeping default Period.")
        return

    deadline = time.time() + 10.0
    confirmed = None
    while time.time() < deadline:
        try:
            vals = page.eval_on_selector_all("input", "els => els.map(e => (e.value || '').trim()).filter(Boolean)")
            for v in vals:
                vl = v.lower()
                if any(p in vl for p in start_patterns):
                    confirmed = [x for x in vals if re.search(r"20\d\d", x)][:4]
                    break
            if confirmed:
                break
        except Exception:
            pass
        time.sleep(0.35)

    if confirmed:
        print("   This month confirmed (Period inputs):", confirmed)
    else:
        print(f"   warning: clicked 'This month' but could not confirm '{start_patterns[0]}' in inputs.")


def select_only_facility(page, facility):
    # Filters প্যানেল বন্ধ থাকলে খুলুন
    facility_header = page.get_by_text("Facility", exact=True).first
    if not facility_header.is_visible():
        page.get_by_text("Filters", exact=True).first.click()
        facility_header.wait_for(state="visible", timeout=STEP_TIMEOUT)

    # Facility লিস্ট খুলুন
    facility_header.click()
    item = page.get_by_text(facility, exact=True).first  # exact: "Sterile" ভার্সনের সাথে গুলাবে না
    item.wait_for(state="visible", timeout=STEP_TIMEOUT)
    item.scroll_into_view_if_needed()
    item.click()

    # যাচাই: ঠিক ১টা ফ্যাসিলিটি টিক হয়েছে কি না
    ticked = page.get_by_text(re.compile(r"^\s*1 of \d+ ticked", re.I)).first
    try:
        ticked.wait_for(state="visible", timeout=15_000)
    except PWTimeout:
        # টেক্সটে ক্লিকে না হলে সরাসরি চেকবক্সে ক্লিক
        item.locator("xpath=ancestor::tr[1]//input[@type='checkbox']").first.click()
        ticked.wait_for(state="visible", timeout=15_000)

    # যাচাই: ফিল্টার সত্যিই "Facility" দিয়ে নেমেছে (স্লো সার্ভারের জন্য বাড়তি সময় + ড্রপডাউন ক্লোজ রিট্রাই)
    narrowed = page.get_by_text(re.compile(r"Narrowed\s+by.*Facility", re.I)).first
    try:
        narrowed.wait_for(state="visible", timeout=20_000)
    except PWTimeout:
        try:
            facility_header.click()
        except Exception:
            pass
        try:
            narrowed.wait_for(state="visible", timeout=STEP_TIMEOUT)
        except PWTimeout:
            if ticked.is_visible():
                print("   warning: 'Narrowed by Facility' banner not visible, but '1 of N ticked' confirmed; continuing...")
            else:
                raise

    # লিস্ট খোলা থাকলে বন্ধ করে দিন, যাতে বাটন ঢেকে না থাকে
    try:
        if item.is_visible():
            facility_header.click()
    except Exception:
        pass

def export_excel(page):
    with page.expect_download(timeout=DOWNLOAD_TIMEOUT) as dl:
        try:
            page.get_by_role("button", name=re.compile(r"Export Excel", re.I)).first.click(timeout=10_000)
        except Exception:
            page.get_by_text("Export Excel").first.click(timeout=10_000)
    return dl.value


def validate_xlsx(path):
    """ফাইল ফাঁকা বা নষ্ট কি না দেখে নেয়।"""
    if path.suffix.lower() not in (".xlsx", ".xlsm"):
        # .xls ইত্যাদি হলে openpyxl পারে না; অন্তত ফাইল ফাঁকা নয় সেটুকু দেখি
        size = path.stat().st_size
        if size < 1024:
            raise RuntimeError(f"ফাইল খুব ছোট ({size} bytes)")
        return -1
    from openpyxl import load_workbook
    wb = load_workbook(path, read_only=True)
    ws = wb.worksheets[0]
    rows = 0
    dates_found = set()
    for r in ws.iter_rows(values_only=True):
        rows += 1
        if r and r[0] is not None:
            v = r[0]
            if isinstance(v, (datetime.datetime, datetime.date)):
                dates_found.add(v.strftime("%Y-%m-%d"))
            else:
                s = str(v).strip()
                m = re.match(r"^(\d{2})-([A-Za-z]{3})-(\d{4})$", s)
                if m:
                    mi = {k.upper(): i + 1 for i, k in enumerate(EN_MONTHS_SHORT)}.get(m.group(2).upper())
                    if mi:
                        dates_found.add(f"{m.group(3)}-{mi:02d}-{m.group(1)}")
    wb.close()
    if rows < 2:
        raise RuntimeError(f"ফাইলে ডাটা নেই (rows={rows})")
    if dates_found:
        print(f"   Excel date span: {min(dates_found)} .. {max(dates_found)} ({len(dates_found)} unique dates)")
    return rows


def fetch_account(browser, acc):
    name = acc["name"]
    dept = str(acc.get("dept") or os.environ.get("EMPRESS_DEPT") or "PR").strip().upper()
    facility = acc.get("facility", DEFAULT_FACILITY)
    excel_out = (OUT / "qa") if dept == "QA" else OUT
    excel_out.mkdir(parents=True, exist_ok=True)
    ctx = browser.new_context(accept_downloads=True, viewport={"width": 1366, "height": 900})
    page = ctx.new_page()
    page.set_default_timeout(STEP_TIMEOUT)
    # ছবি/ফন্ট/মিডিয়া লোড বন্ধ: পেজ দ্রুত হয়, ডাটার কোনো ক্ষতি নেই
    page.route(
        "**/*",
        lambda r: r.abort() if r.request.resource_type in ("image", "font", "media") else r.continue_(),
    )
    try:
        print("-> Login...")
        login(page, acc)

        print("-> Report page...")
        page.goto(REPORT, wait_until="domcontentloaded")
        page.get_by_role("button", name=re.compile(r"Export Excel", re.I)).first.wait_for(
            state="visible", timeout=STEP_TIMEOUT
        )

        print("-> Period preset: This month...")
        select_this_month(page)

        print(f"-> Facility filter: {facility}")
        select_only_facility(page, facility)
        shot(page, f"{name}_filter_ok")

        print("-> Export Excel...")
        t0 = time.time()
        d = export_excel(page)
        suffix = pathlib.Path(d.suggested_filename).suffix or ".xlsx"
        tmp = excel_out / f"{name}.tmp{suffix}"  # এক্সটেনশন আসল ফাইলেরই থাকবে, নইলে openpyxl খুলতে চায় না
        d.save_as(tmp)
        rows = validate_xlsx(tmp)
        final = excel_out / f"{name}{suffix}"
        tmp.replace(final)  # যাচাই পাস করলেই আসল ফাইল বদলায়, নইলে আগেরটা অক্ষত
        print(f"   downloaded ({dept}) in {time.time() - t0:.0f}s, rows={rows}, file={final}")
    except Exception:
        shot(page, f"{name}_99_error")
        try:
            (OUT / f"{name}_99_error.html").write_text(page.content(), encoding="utf-8")
        except Exception:
            pass
        raise
    finally:
        ctx.close()


def main():
    all_ok = True
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        for acc in ACCOUNTS:
            name = acc["name"]
            print(f"\n=== Account: {name} ===")
            for attempt in range(1, MAX_ATTEMPTS + 1):
                try:
                    fetch_account(browser, acc)
                    print("STATUS: OK", name)
                    break
                except LoginError as e:
                    print("STATUS: FAIL (login, no retry)", name, e)
                    all_ok = False
                    break
                except Exception as e:
                    print(f"attempt {attempt}/{MAX_ATTEMPTS} failed:", repr(e))
                    traceback.print_exc()
                    if attempt == MAX_ATTEMPTS:
                        print("STATUS: FAIL", name)
                        all_ok = False
                    else:
                        time.sleep(10 * attempt)
        browser.close()
    if not all_ok:
        sys.exit(1)


if __name__ == "__main__":
    main()
