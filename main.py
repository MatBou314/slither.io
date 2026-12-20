from playwright.sync_api import sync_playwright
import time
import math



path_time = 0
path_tot = 0

with sync_playwright() as p:
    browser = p.chromium.launch(headless=False)
    page = browser.new_page(viewport={"width": 1280, "height": 720})
    page.on("console", lambda msg: print(f"[JS {msg.type}] {msg.text}"))
    page.on("pageerror", lambda err: print(f"[JS ERROR] {err}"))
    page.add_init_script(path="bestAngle.js")
    page.goto("http://slither.com/io")
    print(page.title())
    
    page.get_by_role("textbox", name="Nickname").fill("Matrix bot")
    
    play = page.get_by_text("Play", exact=True).or_(
           page.get_by_text("Play Again", exact=True))
    
    print("start")
    
    while True:
        if play.is_visible():
            last_score_box = page.locator("#lastscore")
            if last_score_box.is_visible():
                result = last_score_box.inner_text()
                print(result)
            page.wait_for_timeout(2000)
            play.click()
            while play.is_visible():
                page.wait_for_timeout(100)
        else:
            #st = time.time()
            angle = page.evaluate("window.bestAngle()")
            #path_time += time.time() - st
            #path_tot += 1
            
            #print(f"{1000 * path_time/path_tot:.2f}ms to find path")

            mx = 640 + math.cos(angle) * 100
            my = 360 + math.sin(angle) * 100
            page.mouse.move(mx, my)

    browser.close()