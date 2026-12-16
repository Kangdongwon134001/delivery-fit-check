from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent
YELLOW = "#ffcc3e"
INK = "#181a14"


def make_icon(size, maskable=False):
    scale = 4
    canvas_size = size * scale
    image = Image.new("RGBA", (canvas_size, canvas_size), YELLOW if maskable else (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    if not maskable:
        draw.rounded_rectangle((0, 0, canvas_size - 1, canvas_size - 1), radius=canvas_size * 0.21, fill=YELLOW)
    mark_scale = canvas_size * (0.69 if maskable else 0.84) / 48
    offset = (canvas_size - 48 * mark_scale) / 2

    def point(x, y):
        return (offset + x * mark_scale, offset + y * mark_scale)

    def box(x1, y1, x2, y2):
        return (*point(x1, y1), *point(x2, y2))

    def line(points, width):
        draw.line([point(x, y) for x, y in points], fill=INK, width=max(1, round(width * mark_scale)), joint="curve")

    draw.rounded_rectangle(box(9, 15.5, 39, 36.5), radius=4 * mark_scale, outline=INK, width=round(2.6 * mark_scale))
    line([(18, 15), (24, 8), (30, 15)], 2.6)
    for x in (17, 31):
        draw.ellipse(box(x - 1.4, 22.6, x + 1.4, 25.4), fill=INK)
    line([(19, 29), (20.5, 30.7), (22, 31.7), (24, 32), (26, 31.7), (27.5, 30.7), (29, 29)], 2.4)
    draw.ellipse(box(29, 29, 45, 45), fill=YELLOW, outline=INK, width=round(2.4 * mark_scale))
    line([(33.8, 37), (36, 39.3), (40.3, 34.3)], 2.2)
    name = ("icon-maskable-" if maskable else "icon-") + str(size) + ".png"
    image.resize((size, size), Image.Resampling.LANCZOS).save(ROOT / name)


if __name__ == "__main__":
    make_icon(192)
    make_icon(512)
    make_icon(512, maskable=True)

