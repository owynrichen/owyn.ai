"""Reads Owyn's photos as sRGB (owyn-9ah.99). The phone saves Display P3 with an embedded profile; read as if it were sRGB,
every colour looks less saturated than it is."""
from io import BytesIO


def open_rgb(path):
    """The photo upright, in sRGB, 8 bit. An image without a profile is taken to be sRGB."""
    from PIL import Image, ImageCms, ImageOps
    im = ImageOps.exif_transpose(Image.open(path))
    icc = im.info.get("icc_profile")
    if not icc:
        return im.convert("RGB")
    out = ImageCms.profileToProfile(im, ImageCms.ImageCmsProfile(BytesIO(icc)), ImageCms.createProfile("sRGB"), outputMode="RGB")
    out.info.pop("icc_profile", None)   # a saved copy must not carry the old profile
    return out
