"""
make_project_thumbs.py — miniatures WebP des galeries projets (popup projet).

Pour chaque image de data.js (window.projectData[*].gallery, type "image"),
crée assets/projet-thumbs/<chemin sans "assets/" ni extension>.webp
(900 px de large max, qualité 72). Les originaux ne sont pas modifiés :
la lightbox continue d'afficher l'image pleine taille.

USAGE : python make_project_thumbs.py   (à relancer après ajout de photos)
"""
import json
import os
import re

from PIL import Image, ImageOps

BASE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(BASE, "assets", "projet-thumbs")
MAX_W = 900
QUALITY = 72


def thumb_rel(path):
    rel = re.sub(r"^assets/", "", path)
    rel = re.sub(r"\.[^./]+$", "", rel)
    return os.path.join(OUT, rel + ".webp")


def gallery_images():
    src = open(os.path.join(BASE, "data.js"), encoding="utf-8").read()
    # every "file_path": "..." whose entry is an image
    for m in re.finditer(r'\{[^{}]*?"?type"?\s*:\s*["\']image["\'][^{}]*?\}', src):
        fp = re.search(r'"?file_path"?\s*:\s*["\']([^"\']+)["\']', m.group(0))
        if fp:
            yield fp.group(1)


def main():
    done = skipped = 0
    for path in sorted(set(gallery_images())):
        if path.startswith("http"):
            continue
        src = os.path.join(BASE, path)
        dst = thumb_rel(path)
        if not os.path.exists(src):
            print("missing:", path)
            continue
        if os.path.exists(dst) and os.path.getmtime(dst) >= os.path.getmtime(src):
            skipped += 1
            continue
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        with Image.open(src) as im:
            im = ImageOps.exif_transpose(im).convert("RGB")
            if im.width > MAX_W:
                im = im.resize((MAX_W, round(im.height * MAX_W / im.width)), Image.LANCZOS)
            im.save(dst, "WEBP", quality=QUALITY, method=6)
        done += 1
        print(f"{path} -> {os.path.relpath(dst, BASE)} ({os.path.getsize(dst)//1024} Ko)")
    print(f"{done} créées, {skipped} à jour")


if __name__ == "__main__":
    main()
