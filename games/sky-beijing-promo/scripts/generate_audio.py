import json
import os
import sys
import urllib.request
import subprocess

api_key = os.environ.get("ARK_API_KEY")
if not api_key:
    print("ARK_API_KEY missing", file=sys.stderr)
    sys.exit(1)

prompt = (
    "一段节奏明快、充满电影感与国风电子融合气息的独立游戏竖屏宣传片配乐与配音。"
    "开场以清脆风声呼啸和律动感电子鼓点切入，融合轻快笛声与现代合成器节拍，整体昂扬、爽快、充满探索感。"
    "年轻活力的游戏推荐官（声音清亮干脆，语速明快自然，带一点兴奋感，普通话标准）紧扣节奏说道："
    "[0.4s:3.2s]“在手绘像素都会的上空，开一架沙燕风筝是什么体验？”"
    "伴随一声轻快的破风音效，鼓点加强，节奏推高，推荐官继续说道："
    "[3.8s:8.2s]“三十六处城市地标，从晨光红墙飞到雪夜霓虹，昼夜天气实时切换！”"
    "[8.8s:12.6s]“从非遗风筝、机关金鹤到脉冲火箭，八款奇趣飞行器随心切换！”"
    "伴随一声清脆的加速音爆音效，音乐进入高潮副歌，推荐官充满激情地说："
    "[13.2s:16.8s]“可以全境摸金带宝撤离，也能低空穿梭空中专送！”"
    "[17.4s:21.2s]“甚至还能在云端拉烟写字，把你的大作画在城市天际线上！”"
    "音乐渐入恢弘收尾，推荐官自信干脆地念出游戏名与口号："
    "[22.0s:25.8s]“云端飞翼，纯网页六十帧，打开就能起飞！”"
    "结尾伴随清脆风铃与干净的合成器余韵在27秒自然收束。"
)

payload = {
    "model": "doubao-seed-audio-1-5-261128",
    "content": [{"type": "text", "text": prompt}],
    "output_format": "wav",
    "audio_config": {
        "sample_rate": 44100,
        "speech_rate": 0,
        "loudness_rate": 0,
        "pitch_rate": 0,
    },
    "include": ["subtitles.srt", "subtitles.jsonl"],
    "watermark": False,
}

req = urllib.request.Request(
    "https://ark.cn-beijing.volces.com/api/v3/contents/generations",
    data=json.dumps(payload).encode("utf-8"),
    headers={
        "Content-Type": "application/json",
        "Authorization": f"Bearer {api_key}",
    },
    method="POST",
)

out_dir = "games/sky-beijing-promo/public/audio"
os.makedirs(out_dir, exist_ok=True)

with urllib.request.urlopen(req, timeout=180) as resp:
    data = json.loads(resp.read().decode("utf-8"))

content = data["content"]
raw_wav = os.path.join(out_dir, "promo-raw.wav")
urllib.request.urlretrieve(content["audios"][0]["url"], raw_wav)

for sub in content.get("subtitles", []):
    urllib.request.urlretrieve(sub["url"], os.path.join(out_dir, f"subtitles.{sub['format']}"))

master_wav = os.path.join(out_dir, "promo-master.wav")
subprocess.run([
    "ffmpeg", "-y", "-i", raw_wav,
    "-af", "loudnorm=I=-14:TP=-1.0:LRA=9",
    "-ar", "44100", "-ac", "2", master_wav
], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

print("SUCCESS! Saved promo-master.wav")
with open(os.path.join(out_dir, "subtitles.srt")) as f:
    print(f.read())
