from playwright.sync_api import sync_playwright
import random
import math


def proximity_score(f, infos):
  dx = f["x"] - infos["x"]
  dy = f["y"] - infos["y"]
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

  in_c1 = (f["x"] - c1_x) ** 2 + (f["y"] - c1_y) ** 2 < R**2
  in_c2 = (f["x"] - c2_x) ** 2 + (f["y"] - c2_y) ** 2 < R**2

  if in_c1 or in_c2:
    return float("inf")

  return dist_sq / (f["sz"] * f["sz"])

def defense(infos):
    if not infos:
        return None
    sc = infos["sc"]
    dangers = infos.get("dangers", [])
    panic_zone = 0
    closest_danger = {"dist_sq": 1}
    if dangers:
      panic_zone = 300000 * sc
      closest_danger = min(dangers, key=lambda d: d["dist_sq"])
      if (closest_danger["dist_sq"] < panic_zone):
        #print("Defense Mode")
        return math.atan2(infos["y"] - closest_danger["y"],
                          infos["x"] - closest_danger["x"])
    return None

def dumb_angle(infos):
  if infos["food"]:
    closest = min(infos["food"], key=lambda f: proximity_score(f, infos))
    return math.atan2(closest["y"] - infos["y"], closest["x"] - infos["x"])
  
  return None

def create_grid(infos):
    if not infos:
        return None

    x, y = infos["x"], infos["y"]
    grid_size = 35 * infos["sc"]
    grid = {}
    
    for f in infos["food"]:
        grid_x = int((f["x"] - x) // grid_size)
        grid_y = int((f["y"] - y) // grid_size)
        if grid_x == 0 and grid_y == 0:
            continue
        if (grid_x, grid_y) not in grid:
            grid[(grid_x, grid_y)] = f["sz"]
        else:
            grid[(grid_x, grid_y)] += f["sz"]

    for d in infos["dangers"]:
        grid_x = int((d["x"] - x) // grid_size)
        grid_y = int((d["y"] - y) // grid_size)
        grid[(grid_x, grid_y)] = -float("Inf")
            
    return grid


dirs = [(1, 0), (1, 1), (0, 1), (-1, 1), (-1, 0), (-1, -1), (0, -1), (1, -1)]

poss_dirs = {}
for i in range(8):
    d = dirs[i]
    poss_dirs[d] = [dirs[(i - 1) % 8], d, dirs[(i + 1) % 8]]
    
def best_path(grid, x, y, dir, depth, visits):
    if depth == 0:
        return 0, None
    
    gain = 0 if ((x, y) in visits or (x, y) not in grid) else grid[(x, y)]
    n_visits = visits | {(x, y)}
    
    best_next = None
    best_score = -float("Inf")
    
    for d in poss_dirs[dir]:
        nx = x + d[0]
        ny = y + d[1]
        score, _ = best_path(grid, nx, ny, d, depth-1, n_visits)
        
        if score > best_score:
            best_score = score
            best_next = (nx, ny)
    
    return best_score + gain, best_next
        

def best_angle(infos):
    angle = defense(infos)
    if angle:
        return angle
    grid = create_grid(infos)
    dir = dirs[round(infos["ang"] / (math.pi / 4)) % 8]
            
    score, next_square = best_path(grid, 0, 0, dir, 8, {(0, 0)})
            
    angle = math.atan2(next_square[1], next_square[0])
            
    if angle is not None or score > 0:
        return angle
        
    print("search failed")
    angle = dumb_angle(infos)
    if angle is not None:
        return angle
    print("No food found")
    return random.uniform(0, 2 * math.pi)

# sourcery skip: avoid-builtin-shadow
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
            last_score_box = page.locator("#lastscore")
            if last_score_box.is_visible():
                result = last_score_box.inner_text()
                print(result)
            page.wait_for_timeout(2000)
            play.click()
            while play.is_visible():
                page.wait_for_timeout(100)
        else:
            infos = page.evaluate("window.getInfos()")
            
            angle = best_angle(infos)

            mx = 640 + math.cos(angle) * 100
            my = 360 + math.sin(angle) * 100
            page.mouse.move(mx, my)
        #page.wait_for_timeout(40)

    browser.close()