---
tags: [decision, design]
---
# Art direction and Nexus performance policy
Back to [[Decisions/Index]].

**Context:** The Nexus is the product's signature and its biggest cost: two full-screen canvases redrawn every frame behind every screen. It also sits behind dense text, so atmosphere must never cost legibility or battery.
**Decisions:**
- Keep the night-sea and galaxy-tree direction; add depth (aurora, haze, twinkle) rather than new subjects. Restraint: the tree stays the one bright thing.
- Performance is a policy, not a tweak: three quality tiers, DPR cap, 30fps on backdrop screens, sleep when hidden, static render under reduced motion, governor steps down only, `?quality=` pins for captures.
- Legibility is solved in the world, not only in CSS: a veil under non-Nexus screens, HUD-aware labels.
- Brand mark is an F grown as a branch with amber nodes; amber stays the single accent. Tokens and contrast are proposed in [[Projects/Fermin-Terminal/Design-System]] for the later CSS unification.
- Marketing captures use demo data at 2x and are retaken once screens land.
**Consequence:** CSS owners can lighten the `main` wash slightly. Retire `#4b5664` text (2.7:1). World colours are duplicated between `world.js` and the proposal; keep them in sync until tokens are shared.
