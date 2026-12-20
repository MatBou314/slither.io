import itertools
from playwright.sync_api import sync_playwright
import random
import math
import time


GRID_SQ_FACTOR = 50
DEPTH = 7
GRID_SZ_FACTOR = (DEPTH + 1) * GRID_SQ_FACTOR
FEAR_RATE = 1

print(GRID_SZ_FACTOR, "pixels of range")


def proximity_score(fx, fy, fsz, infos):
    if fsz == 0:
        return float("inf")
    dx = fx - infos["x"]
    dy = fy - infos["y"]
    dist_sq = dx**2 + dy**2

    ang = infos.get("ang", 0)
    sc = infos.get("sc", 1.0) or 1.0

    R = 42 * sc * 1.15
    dx_perp = R * math.sin(ang)
    dy_perp = R * math.cos(ang)

    c1_x, c1_y = infos["x"] - dx_perp, infos["y"] + dy_perp
    c2_x, c2_y = infos["x"] + dx_perp, infos["y"] - dy_perp

    in_c1 = (fx - c1_x) ** 2 + (fy - c1_y) ** 2 < R**2
    in_c2 = (fx - c2_x) ** 2 + (fy - c2_y) ** 2 < R**2

    if in_c1 or in_c2:
        return float("inf")

    return dist_sq / (fsz * fsz)

def dumb_angle(infos):
    food = infos.get("food")
    if not food:
        return None
    items = [(food[3*i], food[3*i + 1], food[3*i + 2]) for i in range(len(food) // 3)]
    fx, fy, _ = min(items, key=lambda f: proximity_score(f[0], f[1], f[2], infos))
    return math.atan2(fy - infos["y"], fx - infos["x"])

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

  margin = 500 * infos["sc"]
  margin_zone = map_sz - margin
  death_zone = map_sz - margin * 0.2
  for s in grid:
      dist = math.hypot(x + grid_size * s[0] - map_sz, y + grid_size * s[1] - map_sz)
      if dist > death_zone:
          obstacles.add(s)
      elif dist > margin_zone:
          grid[s] += 0.5 * (margin_zone - dist) / grid_size

  bodies = infos["bodies"]
  for i in range(len(bodies) // 2):
    gx = round((bodies[2*i] - x) / grid_size)
    gy = round((bodies[2*i+1] - y) / grid_size)
    for dir in dirs:
        obstacles.add((dir[0] + gx, dir[1] + gy))
    obstacles.add((gx, gy))

  if (0, 0) in obstacles:
      obstacles.remove((0, 0))

  food = infos["food"]
  for i in range(len(food)//3):
      gx = round((food[3*i] - x) / grid_size)
      gy = round((food[3*i + 1] - y) / grid_size)
      if (gx, gy) in obstacles:
          continue
      if (gx, gy) not in grid:
          grid[(gx, gy)] = food[3*i + 2]
      else:
          grid[(gx, gy)] += food[3*i + 2]


  my_sp = infos["sp"]

  danger_time = {}
  for h in infos["heads"]:
      for s in grid:
          dist = math.hypot(
          h["x"] - (x + s[0] * grid_size), h["y"] - (y + s[1] * grid_size)
          )
          grid[s] -= FEAR_RATE * 10 * ((grid_size / max(dist, 1.0)) ** 2)


      # ANTICIPATION
      step_dist = (h["sp"] / my_sp) * grid_size
      angle = h["ang"]

      angles = (angle - 0.4, angle, angle + 0.4)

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
    
    


def best_path(grid, obstacles, danger_time, x, y, dir, depth, visits, time):
    coord = (x, y)
    if coord in obstacles:
        return -1000000000 - depth * 10000, None
    

    if coord in danger_time and danger_time[coord] <= time:
        return -1000000000 - depth * 10000, None
    
    gain = 0 if (coord in visits or coord not in grid) else grid[coord]
    
    if depth == 0:
        return gain, None
    
    is_in_visits = coord in visits
    visits.add(coord)
    
    best_next = None
    best_score = -float("Inf")
    
    for d in poss_dirs[dir]:
        nx = x + d[0]
        ny = y + d[1]
        is_diag = d[0] != 0 and d[1] != 0
        if is_diag and ((x + d[0], y) in obstacles or (x, y + d[1]) in obstacles):
            continue

        step_cost = 1.414 if is_diag else 1.0
        score, _ = best_path(grid, obstacles, danger_time, nx, ny, d, depth-1, visits, time+step_cost)
        
        
        if score > best_score:
            best_score = score
            best_next = (nx, ny)
    if not is_in_visits:
        visits.remove(coord)
    
    return best_score + gain, best_next
        

def best_angle(infos):
    if not infos:
        return random.uniform(0, 2 * math.pi)
    
    grid, obstacles, danger_time = create_grid(infos)
    dir = dirs[round(infos["ang"] / (math.pi / 4)) % 8]

    score, next_square = best_path(grid, obstacles, danger_time, 0, 0, dir, DEPTH, {(0, 0)}, 0)
    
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
            st = time.time()
            infos = page.evaluate(f"window.getInfos({GRID_SZ_FACTOR})")
            info_time += time.time() - st
            info_tot += 1
            
            if not infos:
                continue
            
            st = time.time()
            angle = best_angle(infos)
            path_time += time.time() - st
            path_tot += 1
            
            print(f"Infos: {info_time / info_tot:.3f}s, Path: {path_time / path_tot:.3f}s")
            
            diff = (angle - infos["ang"] + math.pi) % (2 * math.pi) - math.pi
            angle = infos["ang"] + max(-math.pi / 2, min(math.pi / 2, diff * 2.0))

            mx = 640 + math.cos(angle) * 100
            my = 360 + math.sin(angle) * 100
            page.mouse.move(mx, my)

    browser.close()