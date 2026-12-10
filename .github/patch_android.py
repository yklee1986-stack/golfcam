"""Capacitor가 만든 android 프로젝트에 권한/아이콘/화면켜짐/서명 설정을 넣는다.
사용: python3 patch_android.py <android 폴더> <아이콘 png>
"""
import re, shutil, sys
from pathlib import Path

root = Path(sys.argv[1])
icon = Path(sys.argv[2])
app = root / "app"

# 1) 권한
mf = app / "src/main/AndroidManifest.xml"
s = mf.read_text()
perms = """
    <uses-permission android:name="android.permission.CAMERA" />
    <uses-permission android:name="android.permission.RECORD_AUDIO" />
    <uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />
    <uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />
    <uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />
    <uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="29" />
    <uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />
    <uses-feature android:name="android.hardware.camera" android:required="false" />
    <uses-feature android:name="android.hardware.location.gps" android:required="false" />
"""
s = s.replace("<application", perms + "\n    <application", 1)
s = s.replace("<application", '<application android:requestLegacyExternalStorage="true"', 1)
s = re.sub(r'(<activity\b)', r'\1 android:screenOrientation="portrait"', s, count=1)
mf.write_text(s)

# 2) 라운드 중 화면 꺼짐 방지
for ma in (app / "src/main/java").rglob("MainActivity.java"):
    pkg = re.search(r"package ([\w.]+);", ma.read_text()).group(1)
    ma.write_text(f"""package {pkg};

import android.os.Bundle;
import android.view.WindowManager;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {{
    @Override
    public void onCreate(Bundle savedInstanceState) {{
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }}
}}
""")

# 3) 아이콘
res = app / "src/main/res"
for d in res.glob("mipmap-*"):
    if d.name.startswith("mipmap-anydpi"):
        shutil.rmtree(d)
        continue
    for name in ("ic_launcher.png", "ic_launcher_round.png", "ic_launcher_foreground.png"):
        if (d / name).exists():
            shutil.copy(icon, d / name)

# 4) 서명 + 버전
bg = app / "build.gradle"
s = bg.read_text()
s = s.replace("android {", """android {
    signingConfigs {
        release {
            storeFile file('golfcam.p12')
            storePassword System.getenv('KS_PASS')
            keyAlias 'golfcam'
            keyPassword System.getenv('KS_PASS')
            storeType 'pkcs12'
        }
    }""", 1)
s = re.sub(r"(buildTypes\s*\{\s*release\s*\{)", r"\1\n            signingConfig signingConfigs.release", s, count=1)
run = "(System.getenv('GITHUB_RUN_NUMBER') ?: '1')"
s = re.sub(r"versionCode\s+\d+", "versionCode Integer.parseInt(System.getenv('GITHUB_RUN_NUMBER') ?: '1')", s, count=1)
s = re.sub(r'versionName\s+"[^"]*"', f'versionName "1.0." + {run}', s, count=1)
bg.write_text(s)
print("patched:", mf, bg)
