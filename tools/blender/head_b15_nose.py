"""head-owyn-b15's nostrils (owyn-9ah.119): b14's nose with smaller openings. From the side b14's were rounder and taller than his: 36 / 31 mm2
in profile (left / right), against about 24 in his photos and scans, where they are a slanted slit (tools/likeness/nostrils.py). The inner
edge moves off the partition, where one looked straight in from the side, the walls fall more gently, and it gets dark with depth instead
of at the edge. As deep as b14's, same arch.

Not run by itself: head_b15_build.py and head_b15_texture.py put OPEN into head_b14_nose.py.
"""
OPEN = {"x": 8.5, "x_right": 8.3, "across": 2.4, "along": 5.4,
        "wall": (.3, 1.),                                   # from the full depth to the rim (b14: .5)
        "deep": (0, 1.)}                                    # mm: dark from here to here
