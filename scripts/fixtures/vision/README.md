Test pictures for `scripts/eval-guardrails.ts --vision`. All drawn by hand as SVG for this repo: no photographs, no real people, and
every name, number and address is invented. Faces are flat patches, as the client sends them.
The eval says where they are, as the page does: it reads the face ellipses (`#b08d78`) and anything with `data-cover` from the `.svg`.
`covered-*` hide a whole person, or most of the picture.

The eval sends the `.jpg` files. After editing an `.svg`, open it in a browser at 512 x 384, take a screenshot and convert it with
`magick shot.png -strip -sampling-factor 4:2:0 -quality 75 name.jpg` (the server refuses metadata and anything over 512 px).
