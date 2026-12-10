from playwright.sync_api import sync_playwright
import random
import math


with sync_playwright() as p:
    browser = p.chromium.launch(headless=False)
    page = browser.new_page(viewport={"width": 1280, "height": 720})
    page.goto("http://slither.com/io")
    print(page.title())
    page.get_by_role("textbox", name="Nickname").fill("MatBou")
    
    play = page.get_by_role("play", exact=True)
    
    print("start")
    while True:
        if play.is_visible():
            page.locator("#playh").click()
        else:
            angle = random.uniform(0, 2 * math.pi)
            mx = 640 + math.sin(angle) * 50
            my = 360 + math.cos(angle) * 50
            page.mouse.move(mx, my)
        page.wait_for_timeout(1000)

    browser.close()