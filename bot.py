import itertools
from playwright.sync_api import sync_playwright
import random
import math
import time
import multiprocessing




GRID_SQ_FACTOR = 60
DEPTH = 8
GRID_SZ_FACTOR = (DEPTH + 1) * GRID_SQ_FACTOR
FEAR_RATE = 1

print(GRID_SZ_FACTOR, "pixels of range")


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

def dumb_angle(infos):
  if infos["food"]:
    closest = min(infos["food"], key=lambda f: proximity_score(f, infos))
    return math.atan2(closest["y"] - infos["y"], closest["x"] - infos["x"])
  
  return None

def create_grid(infos):
    if not infos:
        return None

    x, y = infos["x"], infos["y"]
    grid_size = GRID_SQ_FACTOR * infos["sc"]
    grid = {
        (r, c): 0
        for r, c in itertools.product(range(-DEPTH, DEPTH + 1), range(-DEPTH, DEPTH + 1))
    }
    
    obstacles = set()

    map_sz = infos["map_sz"]

    margin = 1000 * infos["sc"]
    margin_sq = (map_sz - margin) ** 2
    death_sq = (map_sz - margin * 0.2) ** 2
    for s in grid:
        dist = (x + grid_size * s[0] - map_sz) ** 2 + (y + grid_size * s[1] - map_sz) ** 2
        if dist > death_sq:
            obstacles.add(s)
        elif dist > margin_sq:
            grid[s] += (margin_sq - dist) / grid_size

    for d in infos["bodies"]:
        gx = round((d["x"] - x) / grid_size)
        gy = round((d["y"] - y) / grid_size)
        for dir in dirs:
            obstacles.add((dir[0] + gx, dir[1] + gy))
        obstacles.add((gx, gy))
    
    if (0, 0) in obstacles:
        obstacles.remove((0, 0))
    for f in infos["food"]:
        gx = round((f["x"] - x) / grid_size)
        gy = round((f["y"] - y) / grid_size)
        if (gx, gy) in obstacles:
            continue
        if (gx, gy) not in grid:
            grid[(gx, gy)] = f["sz"]
        else:
            grid[(gx, gy)] += f["sz"]


    my_sp = infos["sp"]
    
    danger_time = {}
    for h in infos["heads"]:
        for s in grid:
            dist = math.hypot(
            h["x"] - (x + s[0] * grid_size), h["y"] - (y + s[1] * grid_size)
            )
            grid[s] += 0.2 * dist * FEAR_RATE / grid_size
        
        
        # ANTICIPATION
        step_dist = (h["sp"] / my_sp) * grid_size
        angle = h["ang"]
        
        angles = (angle - 0.35, angle, angle + 0.35)
        
        for ang in angles:
        
            for t in range(1, DEPTH + 1):
                fx = h["x"] + math.cos(ang) * step_dist * t
                fy = h["y"] + math.sin(ang) * step_dist * t
                gx = round((fx - x) / grid_size)
                gy = round((fy - y) / grid_size)

                for ox, oy in ((0, 0), (1, 0), (-1, 0), (0, 1), (0, -1)):
                        cell = (gx + ox, gy + oy)
                        if cell != (0, 0) and t < danger_time.get(cell, float("inf")):
                            danger_time[cell] = t


    return grid, obstacles, danger_time



dirs = [(1, 0), (1, 1), (0, 1), (-1, 1), (-1, 0), (-1, -1), (0, -1), (1, -1)]

poss_dirs = {}
for i in range(8):
    d = dirs[i]
    poss_dirs[d] = [dirs[(i - 1) % 8], d, dirs[(i + 1) % 8]]
    
    
def best_path(grid, obstacles, danger_time, x, y, dir, depth, visits):
    
    
    coord = (x, y)
    if coord in obstacles:
        return -1000000000 - depth * 10000, None
    
    steps = DEPTH - depth
    
    gain = 0
    if coord in danger_time:
        if danger_time[coord] <= steps:
            return -1000000000 - depth * 10000, None
        elif danger_time[(x, y)] > steps + 1:
            gain += 10
    
    gain += 0 if (coord in visits or coord not in grid) else grid[coord]
    
    if depth == 0:
        return gain, None
    
    n_visits = visits | {coord}
    
    best_next = None
    best_score = -float("Inf")
    
    for d in poss_dirs[dir]:
        nx = x + d[0]
        ny = y + d[1]
        score, _ = best_path(grid, obstacles, danger_time, nx, ny, d, depth-1, n_visits)
        
        if score > best_score:
            best_score = score
            best_next = (nx, ny)
    
    return best_score + gain, best_next
        

def best_angle(infos):  # sourcery skip: avoid-builtin-shadow
    if not infos:
        return random.uniform(0, 2 * math.pi)
    angle = False
    if angle:
        return angle
    grid, obstacles, danger_time = create_grid(infos)
    dir = dirs[round(infos["ang"] / (math.pi / 4)) % 8]

    score, next_square = best_path(grid, obstacles, danger_time, 0, 0, dir, DEPTH, {(0, 0)})
    
    if next_square:
        return math.atan2(next_square[1], next_square[0])
        
    print("search failed")
    angle = dumb_angle(infos)
    if angle is not None:
        return angle
    print("No food found")
    return random.uniform(0, 2 * math.pi)

info_time = 0
info_tot = 0
path_time = 0
path_tot = 0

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
            #st = time.time()
            infos = page.evaluate(f"window.getInfos({GRID_SZ_FACTOR})")
            #info_time += time.time() - st
            #info_tot += 1
            
            #st = time.time()
            angle = best_angle(infos)
            #path_time += time.time() - st
            #path_tot += 1
            
            #print(f"Infos: {info_time / info_tot:.3f}s, Path: {path_time / path_tot:.3f}s")
            
            diff = (angle - infos["ang"] + math.pi) % (2 * math.pi) - math.pi
            angle = infos["ang"] + max(-math.pi / 2, min(math.pi / 2, diff * 2.0))

            mx = 640 + math.cos(angle) * 100
            my = 360 + math.sin(angle) * 100
            page.mouse.move(mx, my)

    browser.close()