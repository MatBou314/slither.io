import math
import re
import statistics
import time
from playwright.sync_api import sync_playwright

GAME_URL = "http://slither.com/io"
NICKNAME = "ApexBot"
VIEW_W = 1280
VIEW_H = 720
CENTER_X = VIEW_W / 2
CENTER_Y = VIEW_H / 2
MOUSE_RADIUS = 230
TICK_MS = 22  # ~45 Hz : réactif sans saturer Chromium


def parse_score(text: str) -> int | None:
    digits = re.findall(r"\d[\d,\s]*", text)
    if not digits:
        return None
    cleaned = re.sub(r"[^\d]", "", digits[-1])
    return int(cleaned) if cleaned else None


def main() -> None:
    scores: list[int] = []
    durations: list[float] = []
    is_boosting = False
    was_alive = False
    game_start = 0.0

    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=False,
            args=[
                "--disable-background-timer-throttling",
                "--disable-renderer-backgrounding",
            ],
        )
        page = browser.new_page(viewport={"width": VIEW_W, "height": VIEW_H})
        page.on("pageerror", lambda err: print(f"[JS ERROR] {err}"))
        page.add_init_script(path="gemAngle.js")
        page.goto(GAME_URL, wait_until="domcontentloaded")
        print(f"Ouvert : {page.title()}")

        nickname_box = page.get_by_role("textbox", name="Nickname")
        play_btn = page.get_by_text("Play", exact=True).or_(
            page.get_by_text("Play Again", exact=True)
        )
        last_score_box = page.locator("#lastscore")

        try:
            while True:
                tick_start = time.perf_counter()

                # Si la partie vient de se terminer ou n'a pas commencé
                res = None
                try:
                    res = page.evaluate("window.slitherBot ? window.slitherBot.step() : null")
                except Exception as exc:
                    print(f"[EVAL WARN] {exc}")
                    page.wait_for_timeout(150)
                    continue

                alive = bool(res and res.get("alive"))

                if alive:
                    if not was_alive:
                        was_alive = True
                        game_start = time.perf_counter()

                    angle = res.get("angle")
                    want_boost = bool(res.get("boost"))

                    if angle is not None and math.isfinite(angle):
                        mx = CENTER_X + math.cos(angle) * MOUSE_RADIUS
                        my = CENTER_Y + math.sin(angle) * MOUSE_RADIUS
                        page.mouse.move(mx, my)

                    if want_boost != is_boosting:
                        if want_boost:
                            page.mouse.down()
                        else:
                            page.mouse.up()
                        is_boosting = want_boost

                else:
                    # Relâche impérativement le clic gauche hors partie
                    if is_boosting:
                        page.mouse.up()
                        is_boosting = False

                    if was_alive:
                        was_alive = False
                        dur = time.perf_counter() - game_start
                        durations.append(dur)
                        page.wait_for_timeout(900)  # laisse #lastscore s'afficher

                        score_val = None
                        try:
                            if last_score_box.is_visible():
                                score_val = parse_score(last_score_box.inner_text())
                        except Exception:
                            pass

                        if score_val is not None:
                            scores.append(score_val)
                            avg = sum(scores) / len(scores)
                            med = statistics.median(scores)
                            print(
                                f"[Partie {len(scores):>3}] Score: {score_val:>6} | "
                                f"Moy: {avg:>7.1f} | Med: {med:>6.0f} | "
                                f"Max: {max(scores):>6} | Durée: {dur:>5.1f}s"
                            )
                        else:
                            print(f"[Fin de partie] Durée: {dur:.1f}s (score non lu)")

                    # Relance proprement la partie
                    try:
                        if play_btn.first.is_visible():
                            if nickname_box.is_visible():
                                nickname_box.fill(NICKNAME)
                            page.wait_for_timeout(600)
                            play_btn.first.click(timeout=3000)

                            # Attend au plus 5s que la partie démarre
                            deadline = time.perf_counter() + 5.0
                            while time.perf_counter() < deadline:
                                if not play_btn.first.is_visible():
                                    break
                                page.wait_for_timeout(120)
                        else:
                            page.wait_for_timeout(150)
                    except Exception:
                        page.wait_for_timeout(300)
                    continue

                elapsed_ms = (time.perf_counter() - tick_start) * 1000
                wait_ms = max(4, int(TICK_MS - elapsed_ms))
                page.wait_for_timeout(wait_ms)

        except KeyboardInterrupt:
            print("\nArrêt demandé.")
        finally:
            if is_boosting:
                try:
                    page.mouse.up()
                except Exception:
                    pass
            if scores:
                print(
                    f"\nBilan ({len(scores)} parties) — "
                    f"Moy: {sum(scores) / len(scores):.1f} | "
                    f"Med: {statistics.median(scores):.0f} | "
                    f"Max: {max(scores)} | "
                    f"Min: {min(scores)}"
                )
            browser.close()


if __name__ == "__main__":
    main()