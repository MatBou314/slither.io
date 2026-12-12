from playwright.sync_api import sync_playwright
import random
import math


def proximity_score(f, infos):
  dx = f["xx"] - infos["x"]
  dy = f["yy"] - infos["y"]
  dist_sq = dx**2 + dy**2
  
  ang = infos.get("ang", 0)
  sc = infos.get("sc", 1.0)

  # Rayon de braquage + 15 % de marge
  R = 42 * (sc or 1.0) * 1.15
  dx_perp = R * math.sin(ang)
  dy_perp = R * math.cos(ang)

  # Centres des deux cercles morts (gauche et droite de la tête)
  c1_x, c1_y = infos["x"] - dx_perp, infos["y"] + dy_perp
  c2_x, c2_y = infos["x"] + dx_perp, infos["y"] - dy_perp

  in_c1 = (f["xx"] - c1_x) ** 2 + (f["yy"] - c1_y) ** 2 < R**2
  in_c2 = (f["xx"] - c2_x) ** 2 + (f["yy"] - c2_y) ** 2 < R**2

  if in_c1 or in_c2:
    return float("inf")

  return dist_sq / (f["sz"] * f["sz"])


with sync_playwright() as p:
    browser = p.chromium.launch(headless=False)
    page = browser.new_page(viewport={"width": 1280, "height": 720})
    page.add_init_script(path="scanner.js")
    page.goto("http://slither.com/io")
    print(page.title())
    
    
    page.get_by_role("textbox", name="Nickname").fill("Matrix bot")
    
    play = page.get_by_text("Play", exact=True).or_(
           page.get_by_text("Play Again", exact=True))
    
    print("start")
    
    while True:
        if play.is_visible():
            #print("Play button found")
            last_score_box = page.locator("#lastscore")
            if last_score_box.is_visible():
                result = last_score_box.inner_text()
                print(result)
            page.wait_for_timeout(2000)
            #print("Clicking play button...")
            play.click()
            #print("waiting for game to start...")
            while play.is_visible():
                page.wait_for_timeout(100)
            #print("Game started!")
        else:
            infos = page.evaluate("window.getInfos()")
            
            if infos:
                sc = infos["sc"]
            
                dangers = infos.get("dangers", [])
                panic_zone = 0
                closest_danger = {"dist_sq": 1}
                if dangers:
                    panic_zone = 300000 * sc
                    closest_danger = min(dangers, key=lambda d: d["dist_sq"])
            
                if (closest_danger["dist_sq"] < panic_zone):
                    #print("Defense mode")
                    angle = math.atan2(infos["y"] - closest_danger["y"], infos["x"] - closest_danger["x"] )
            
                elif infos["food"]:
                    closest = min(infos["food"], key=lambda f: proximity_score(f, infos))
                    angle = math.atan2(closest["yy"] - infos["y"], closest["xx"] - infos["x"])
                    #print("Food found, angle: ", angle)
            else:
                print("No food found")
                angle = random.uniform(0, 2 * math.pi)
            mx = 640 + math.cos(angle) * 100
            my = 360 + math.sin(angle) * 100
            page.mouse.move(mx, my)
        page.wait_for_timeout(40)

    browser.close()