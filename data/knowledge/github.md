---
title: "Owyn's public GitHub repositories"
source: "https://github.com/owynrichen"
fetched: "2026-12-24"
kind: "code"
---

> Owyn's own (non-fork) public repositories on GitHub, with each README's opening.

## owyn.ai

Repository: https://github.com/owynrichen/owyn.ai (last push 2026-12-24, TypeScript)

# owyn.ai

A public "talk to Owyn" site, and later an art installation: a 3D likeness of Owyn Richen that listens, answers in his
cloned voice and lip-syncs. **It is an AI likeness, not Owyn.** It can be wrong and makes no commitments for him; an
"AI likeness" label saying so is always on screen.

Live at https://owyn.ai.

## Features

**Conversation**
- Hands-free voice after one tap, with barge-in (talk over it) and push-to-talk; typed input in the hidden panel.
- Streaming speech-to-text with server-side end of turn (Deepgram Flux on Workers AI, batch fallback).
- LLM with a fallback model when the primary is slow or fails; a replaceable Markdown persona.
- Speech in Owyn's ElevenLabs voi

## wiz-war

Repository: https://github.com/owynrichen/wiz-war (last push 2026-12-23, TypeScript)

# Wiz-War Online

Duel up to three other wizards in a shifting stone maze: sling spells, steal treasure and get home before you're
zapped. A web-based, multiplayer version of the board game **Wiz-War (8th edition)** for 2–4 players, with the Malefic Curses and Bestial Forces expansions, on a painted
2D board or a 3D tabletop, against friends or Casual, Tactical and Competitive computer opponents.

## Screenshots

Regenerate them with `npm run build && node tools/readme-shots.mjs` (Playwright and `cwebp`; our own art only).

## Features

- **2D and 3D boards:** a painted top-down board, or a 3D tabletop with modelled wizards, transformed forms,
  treasures and board objects, animation, spell 

## cloudflare-tunnel-autoupdate

Repository: https://github.com/owynrichen/cloudflare-tunnel-autoupdate (last push 2026-10-19, Python)

Proxmox Cloudflare Sync

Synchronize Proxmox guest IPs with Cloudflare DNS and cloudflared tunnel routes.

Features
- Monitor multiple proxmox hosts/VMs and update Cloudflare DNS records
- Update cloudflared tunnel routes via API when guest IPs change
- Durable sqlite state DB
- Config via dotenv (.env)
- Extensive unit tests with network/subprocess mocking

## flight-checklist

Repository: https://github.com/owynrichen/flight-checklist (last push 2026-08-31, Python)

Checklist conversion toolkit

This repository contains scripts and templates to convert checklist source Markdown (Combined_VFR_IFR_Ch1.md) into a duplex, US half‑letter laminated checklist.

## owynrichen.com

Repository: https://github.com/owynrichen/owynrichen.com (last push 2026-12-24, JavaScript)
Description: Test repo for owynrichen.com

# owynrichen.com
Test repo for owynrichen.com

## owyn-voice-api

Repository: https://github.com/owynrichen/owyn-voice-api (last push 2025-03-15, Python)

# owyn-voice-api

others require CUDA)

# Docker/Podman

To run this in a container, you can (using podman) run the following:

Docker commands are basically the same.

## owyn-pr-agent

Repository: https://github.com/owynrichen/owyn-pr-agent (last push 2025-02-18, Python)
Description: Playing around with CrewAI/Agent Stack

# Owyn PR Agent

## threejs-play

Repository: https://github.com/owynrichen/threejs-play (last push 2024-12-14, HTML)

# Three.js Playground

Using this to try out some Three.js funps

## SoftBodyTest

Repository: https://github.com/owynrichen/SoftBodyTest (last push 2019-08-12, C#)

# SoftBodyTest

This is a test project that I wrote to help figure out good values for various variables for the Jellyfier class written using
the tutorial shared on YouTube by Kristin Stock, here.

The tutorial is super helpful, I encourage you to check it out.

## MusicVideo2

Repository: https://github.com/owynrichen/MusicVideo2 (last push 2019-01-03, C#)

The Beat Kitchen Music Video Template 2

This is some code I pulled together to generate some basic music videos for instrumentals my buddy and I write.

The audio code and some of the spectral visualizations were built by following an awesome set of tutorials on YouTube
by Peer Play, here's the first one: https://www.youtube.com/watch?v=4Av788P9stk

The results of this template output an audio visualization that looks similar to this.

Unity Asset Requirements
* Unity Post Processing Stack - v1.0.4 https://assetstore.unity.com/packages/essentials/post-processing-stack-83912
* Unity Recorder - v1.0.2 https://assetstore.unity.com/packages/essentials/unity-recorder-94079
* Aura Volumetric Ligh

## MusicVideo

Repository: https://github.com/owynrichen/MusicVideo (last push 2019-01-03, C#)

The Beat Kitchen Music Video Template

This is some code I pulled together to generate some basic music videos for instrumentals my buddy and I write.

The audio code and some of the spectral visualizations were built by following an awesome set of tutorials on YouTube
by Peer Play, here's the first one: https://www.youtube.com/watch?v=4Av788P9stk

The result is an audio visualization that looks like the below image, and can be configured to color switch.

Unity Asset Requirements
* Unity Post Processing Stack - v1.0.4 https://assetstore.unity.com/packages/essentials/post-processing-stack-83912
* Unity Recorder - v1.0.2 https://assetstore.unity.com/packages/essentials/unity-recorder-94079

T

## animalpants

Repository: https://github.com/owynrichen/animalpants (last push 2016-07-12, Objective-C)
Description: The source code and assets to the iPad game Animal Pants

Animal Pants

This depends on cocos2d version 2.1 beta 2 (https://github.com/cocos2d/cocos2d-iphone-classic/tree/release-2.1-beta2)
and expects it to be in the buildpath in the same directory as Animal Pants.

## chromecast_gallery

Repository: https://github.com/owynrichen/chromecast_gallery (last push 2016-01-19, JavaScript)
Description: Runs a playlist of photos and videos, transitioning seamlessly between them and applying a Ken Burns effect on the photos, on a chromecast device.

Chromecast Photo/Video Gallery

Runs a playlist of photos and videos, transitioning seamlessly between then
and applying a Ken Burns effect on the photos.  Also provides a simple node-
based server backed by sqlite3 for management. Written to present
on a Chromecast device, with the sender being a simple playlist management
console with the receiver doing the lifting, although pieces (such as the
the media_gallery.js could be used outside of that
use-case in a standalone fashion.

Depends on jQuery for the media_gallery & receiver, and jQuery and jQueryUI for
the controller.

To get it up and running, simply run:

Yes, I know there are no tests right now.  Sometime I will get around to it :)

## oneblood

Repository: https://github.com/owynrichen/oneblood (last push 2015-10-12, HTML)

## map_render

Repository: https://github.com/owynrichen/map_render (last push 2015-04-18, JavaScript)
