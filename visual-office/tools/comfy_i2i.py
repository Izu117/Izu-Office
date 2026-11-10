"""img2img through a local ComfyUI API. Usage: comfy_i2i.py <in.png> <out.png> <denoise> <seed> <positive> [negative]
Uploads the input, runs checkpoint img2img, fetches the PreviewImage result (temp, nothing saved in the ComfyUI output dir)."""
import json, sys, time, urllib.request, urllib.parse, uuid, io
from PIL import Image
U = "http://127.0.0.1:8188"
src, out, denoise, seed, pos = sys.argv[1], sys.argv[2], float(sys.argv[3]), int(sys.argv[4]), sys.argv[5]
neg = sys.argv[6] if len(sys.argv) > 6 else "blurry, realistic, 3d, photo, text, watermark, signature, extra limbs, deformed, lowres, jpeg artifacts, gradient background"
im = Image.open(src).convert("RGB").resize((1344, 768), Image.LANCZOS); buf = io.BytesIO(); im.save(buf, "PNG")
name = "izu_" + uuid.uuid4().hex[:8] + ".png"; b = "----izu" + uuid.uuid4().hex
body = (f"--{b}\r\nContent-Disposition: form-data; name=\"image\"; filename=\"{name}\"\r\nContent-Type: image/png\r\n\r\n").encode() + buf.getvalue() + f"\r\n--{b}--\r\n".encode()
urllib.request.urlopen(urllib.request.Request(U + "/upload/image", body, {"Content-Type": "multipart/form-data; boundary=" + b}))
g = {
 "1": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": "waiIllustriousSDXL_v170.safetensors"}},
 "2": {"class_type": "LoadImage", "inputs": {"image": name}},
 "3": {"class_type": "VAEEncode", "inputs": {"pixels": ["2", 0], "vae": ["1", 2]}},
 "4": {"class_type": "CLIPTextEncode", "inputs": {"text": pos, "clip": ["1", 1]}},
 "5": {"class_type": "CLIPTextEncode", "inputs": {"text": neg, "clip": ["1", 1]}},
 "6": {"class_type": "KSampler", "inputs": {"model": ["1", 0], "positive": ["4", 0], "negative": ["5", 0], "latent_image": ["3", 0],
        "seed": seed, "steps": 26, "cfg": 5.5, "sampler_name": "euler_ancestral", "scheduler": "normal", "denoise": denoise}},
 "7": {"class_type": "VAEDecode", "inputs": {"samples": ["6", 0], "vae": ["1", 2]}},
 "8": {"class_type": "PreviewImage", "inputs": {"images": ["7", 0]}}}
r = json.load(urllib.request.urlopen(urllib.request.Request(U + "/prompt", json.dumps({"prompt": g}).encode(), {"Content-Type": "application/json"})))
pid = r["prompt_id"]; t0 = time.time()
while time.time() - t0 < 300:
    h = json.load(urllib.request.urlopen(U + "/history/" + pid))
    if pid in h:
        st = h[pid].get("status", {})
        if st.get("status_str") == "error": print("ERROR", json.dumps(st)[:800]); sys.exit(1)
        o = h[pid]["outputs"]["8"]["images"][0]
        data = urllib.request.urlopen(U + "/view?" + urllib.parse.urlencode(o)).read(); open(out, "wb").write(data)
        print(out, round(time.time() - t0, 1), "s"); sys.exit(0)
    time.sleep(1.5)
print("timeout"); sys.exit(1)
