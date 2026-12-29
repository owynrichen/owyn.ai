# Open bodies and rigs, compared with ours

Last reviewed: 2026-12-28

For owyn-wkk.66. Owyn: "body and shoulders a little better but not good yet", poses "too rigid; the whole body must move";
he asked to compare open rigs (ActionForge, Quaternius) with his. Licences were read on the publishers' pages on 2026-12-28.

## In short

- **Keep our body and skeleton.** It already has the bones the open rigs have (three in the spine, collarbones, twist
  bones), plus a shoulder helper they lack. Another body would mean a new neck join and every garment redrafted, for no
  bone we are missing.
- **The stiffness was ours.** Nothing ever turned the three spine bones: the page cancelled the hips' tilt at the waist, and
  clips drove only the arms. The trunk was one solid block on moving legs.
- **Two faults in the weights**, hidden or half hidden by that: a quarter of the shirt's hem was tied to the chest, and the
  muscle between neck and shoulder followed the collarbone half as much as on the CC0 body.
- **Fixed that way:** [body spec, section 19](body-spec.md#19-the-trunk-in-motion-as-built).
- **Clips were a supplement at first; since owyn-wkk.67 they are the base** (Owyn, round 4), with the rules on top:
  [motion from clips](../architecture/client.md#motion-from-clips-srcmotionts-srcclipsts-srcrigts). The free idle clips are 1.3 to 2.9 s long and
  move the chest less than people expect of a man standing for minutes, so they are not enough alone.

## Licences

The body GLB is public, so a source must allow passing files on.

| Source | What it is | Licence | Usable here |
| --- | --- | --- | --- |
| [Quaternius Universal Base Characters](https://quaternius.com/packs/universalbasecharacters.html) | 6 stylised bodies, one humanoid rig | CC0 | Yes |
| [Quaternius Universal Animation Library](https://quaternius.itch.io/universal-animation-library), [2](https://quaternius.com/packs/universalanimationlibrary2.html) | 120+ and 130+ clips on that rig (part free, the rest paid; all CC0) | CC0 | Yes |
| [ActionForge](https://actionforge.app) | Browser animation tool. Its rig and clips **are Quaternius's**, repackaged ([notices](https://actionforge.app/THIRD-PARTY-NOTICES.txt)) | Clips, rig, props CC0; the tool all rights reserved | Its clips yes, its code no |
| [Mesh2Motion](https://github.com/Mesh2Motion/mesh2motion-app) | Mannequin, rig and about 215 clips, Unreal-style names | CC0 (code MIT) | Yes; two clips already in use |
| [MakeHuman / MPFB2](https://github.com/makehumancommunity/mpfb2/blob/master/LICENSE.md) | Our body's source; default, game engine, Mixamo and Rigify rigs with weights | Assets CC0 (code GPL-3.0) | Yes, in use |
| [Rigify](https://projects.blender.org/blender/blender) | Blender's rig generator | GPL code; what it makes is yours | Yes, for authoring in Blender |
| [VRM 1.0](https://github.com/vrm-c/vrm-specification/blob/master/specification/VRMC_vrm-1.0/humanoid.md) | A bone standard, not a body; each model has its own licence | Per model | As a naming reference |
| [Mixamo](https://community.adobe.com/questions-696/mixamo-faq-licensing-royalties-ownership-eula-and-tos-589400) | Bodies, auto-rigger, clips | Free to use; raw files may not be distributed | Locally only, not committed |
| Ready Player Me | Avatars | CC BY-NC-SA for avatars made on its site; services closed 2026-01-31 | **No** (non-commercial) |
| [100STYLE](https://zenodo.org/records/8127870) | Motion capture, walking and idling | CC BY 4.0 | Yes, with credit; not needed yet |

## The rigs

| | Ours | Quaternius / ActionForge / Mesh2Motion | Mixamo | MPFB default | Rigify | VRM |
| --- | --- | --- | --- | --- | --- | --- |
| Spine over the pelvis | 3 | 3 | 3 | 5 | 3 | 1 to 3 |
| Neck | 1, with shared weights to the head | 1 | 1 | 3 | 2 | 1 |
| Collarbones | yes | yes | yes | yes, plus a shoulder bone | yes | optional |
| Shoulder helper | yes, half turn | no | no | second shoulder bone | yes (MPFB's version) | no |
| Forearm twist | yes | no | no | split forearm | split limbs | no |
| Pelvis | one | one | one | one, plus left and right | one, plus helpers | one |
| Corrective shapes | none | none (checked in the file) | none | none | none | none |

Measured on the files (Mesh2Motion's mannequin at Owyn's height; his body as joined to the head):

| | His body before | CC0 mannequin | Now |
| --- | --- | --- | --- |
| Shirt hem, share held by the chest bone | 0.22 to 0.33 | 0.00 | 0.00 |
| Halfway from neck to shoulder: chest / collarbone | 0.34 / 0.31 | 0.05 / 0.56 | near the joint the chest's share goes to the collarbone, by up to 60 % |
| Shoulder joint against the inner end of the collarbone | 30 mm below | 20 mm above | unchanged (shape, see below) |

**His shoulders slope more than the mannequin's.** That is the rest shape, fitted in earlier rounds with Owyn and tied to the suit, so
it was left alone. If the shoulders still look wrong standing still, raising the joint in `SHOULDER` (`tools/blender/body_build.py`)
is the next thing to try; his body scan settles it.

## The clips

How far each part turns over a loop, in degrees (Mesh2Motion, forward/back pitch unless said):

| Clip | Length | Pelvis | Chest | Collarbone | Note |
| --- | --- | --- | --- | --- | --- |
| `idle-a` | 3.1 s | 1.6 | 1.6 | up to 2.2 roll | leans as one piece |
| `idle-subtle` | 2.5 s | 0 | 0 | 0 | only bobs 9 mm |
| `idle-talking` | 3.6 s | 0 | 6.4 | with the chest | shared evenly by the two upper spine bones; the neck gives half back |
| `idle-listening` | 1.6 s | 0 | 4.5 | up to 5.3 roll | shared by all three |
| `sitting-idle` | 2.0 s | 0 | 2.9 | with the chest | |
| `sitting-talking` | 3.6 s | 0 | 6.1 | with the chest | pelvis pinned to the seat |
| `idle-rail` | 2.5 s | 0 | 2.5 | with the chest | leaning on a rail |

What was taken from them: bend shared along the spine and never in one joint, a chest range of 3 to 6 degrees, shoulders that move on
their own, a neck that gives part of it back, a pelvis pinned when seated. None has a shift of weight from leg to leg or a
turn of the chest, which is most of what makes a standing man look alive, so those are rules.

## Options

| Option | For | Against | Verdict |
| --- | --- | --- | --- |
| **Keep the rig, fix weights, move the spine** | Fixes the cause; no download; never loops; eye contact and garments keep working | Our numbers, to tune by eye | **Done** |
| Swap in Quaternius's body | Clean topology | Stylised, not him; new neck join, all garments again; same bones | No |
| MPFB's 5-bone spine | Smoother deep bends | Three is enough for the 13 degrees he bends; more bones on phones | Not now |
| CC0 clips as the base | Hand-animated | 2 to 4 s loops show in minutes; hands miss our props | **Done** in owyn-wkk.67, with hands kept on the props by IK |
| Clips of Owyn himself | His own body language | Needs his video ([body spec](body-spec.md#11-capture-instructions)) | Best later |
| Corrective shapes | Best deep shoulder bends | One set per garment | Only if his scan's shoulders need it |
