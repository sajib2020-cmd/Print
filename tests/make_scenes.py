"""Synthetic phone photos with a known card position, for testing detection."""
import sys, json, numpy as np, cv2
out = sys.argv[1]
rng = np.random.default_rng(7)

def card(w=856, h=540, base=(225, 238, 232)):
    c = np.full((h, w, 3), base, np.uint8)
    cv2.rectangle(c, (0, 0), (w, 90), (60, 120, 40), -1)
    cv2.putText(c, "SAMPLE ID CARD - TEST ONLY", (60, 60), cv2.FONT_HERSHEY_SIMPLEX, 1.3, (255, 255, 255), 3)
    cv2.rectangle(c, (40, 130), (260, 420), (90, 90, 110), -1)
    cv2.circle(c, (150, 230), 55, (150, 170, 200), -1)
    for i, t in enumerate(["Name: TEST PERSON", "Date of Birth: 01 Jan 2000", "ID NO: 000 000 0000"]):
        cv2.putText(c, t, (300, 200 + i * 80), cv2.FONT_HERSHEY_SIMPLEX, 1.1, (30, 30, 30), 2)
    return c

def background(kind, W, H):
    if kind == "dark": bg = np.full((H, W, 3), (45, 50, 55), np.float32)
    elif kind == "wood":
        y = np.arange(H)[:, None]; x = np.arange(W)[None, :]
        g = np.sin(y / 17 + np.sin(x / 140) * 3) * 22
        bg = np.dstack([60 + g, 100 + g, 150 + g]).astype(np.float32)
    elif kind == "light": bg = np.full((H, W, 3), (190, 188, 185), np.float32)
    elif kind == "cloth":
        bg = np.full((H, W, 3), (120, 80, 70), np.float32)
        n = cv2.resize(rng.normal(0, 30, (H // 6, W // 6)).astype(np.float32), (W, H)); bg += n[..., None]
    else: bg = np.full((H, W, 3), (80, 140, 90), np.float32)
    return bg + rng.normal(0, 4, bg.shape)

W, H = 1600, 1200
cases = {
  "straight_dark":  ("dark",  [[360,330],[1240,330],[1240,885],[360,885]], False),
  "tilted_wood":    ("wood",  [[330,260],[1270,390],[1160,990],[230,840]], False),
  "perspective":    ("green", [[470,300],[1150,310],[1360,900],[260,880]], False),
  "light_table":    ("light", [[380,300],[1230,340],[1200,900],[350,850]], False),
  "cloth_shadow":   ("cloth", [[300,350],[1180,250],[1290,800],[400,930]], True),
  "rot35":          ("dark",  [[560,180],[1280,690],[960,1140],[240,630]], False),
  "portrait":       ("wood",  [[560,130],[1080,150],[1060,1020],[530,1000]], False),
  "finger":         ("dark",  [[360,320],[1240,340],[1225,895],[355,870]], False),
}
meta = {}
for name, (kind, q, shadow) in cases.items():
    q = np.float32(q); c = card()
    src = np.float32([[0,0],[856,0],[856,540],[0,540]])
    if name == "portrait": c_src = np.float32([[0,540],[0,0],[856,0],[856,540]])
    else: c_src = src
    M = cv2.getPerspectiveTransform(c_src, q)
    img = background(kind, W, H)
    warped = cv2.warpPerspective(c, M, (W, H), flags=cv2.INTER_LINEAR)
    m = cv2.warpPerspective(np.full(c.shape[:2], 255, np.uint8), M, (W, H))[..., None] / 255.0
    img = img * (1 - m) + warped * m
    if name == "finger": cv2.ellipse(img, (800, 900), (70, 130), 10, 0, 360, (130, 160, 210), -1)
    if shadow:
        ramp = np.linspace(0.5, 1.05, W)[None, :, None]; img = img * ramp
    img = np.clip(cv2.GaussianBlur(img, (3, 3), 0), 0, 255).astype(np.uint8)
    cv2.imwrite(f"{out}/{name}.jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 90])
    cv2.cvtColor(img, cv2.COLOR_BGR2RGBA).tofile(f"{out}/{name}.rgba")
    meta[name] = {"w": W, "h": H, "quad": q.tolist()}
# nothing to find
img = np.clip(background("dark", W, H), 0, 255).astype(np.uint8)
cv2.cvtColor(img, cv2.COLOR_BGR2RGBA).tofile(f"{out}/empty.rgba"); meta["empty"] = {"w": W, "h": H, "quad": None}
json.dump(meta, open(f"{out}/meta.json", "w"))
