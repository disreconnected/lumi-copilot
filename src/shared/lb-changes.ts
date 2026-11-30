// Lorebook proposal blocks: parser, repair, strip/rebuild, history lines. Port of ST-Copilot
// src/features/feature-lorebook-engine.js:445-518 and feature-lorebook-ui.js:14-17,146-165, src/api.js:104-127
// (MIT, Copyright (c) 2026 Quaren). Spec: docs/st-copilot-spec.md Part 3 §3.3, §3.5; design: docs/phase2-design.md.

export type LbAction = 'add' | 'edit' | 'patch' | 'prepend' | 'append' | 'delete';

export interface LbPatch {
    search: string;
    replace: string;
}

export interface LbChange {
    action: LbAction;
    worldName?: string;
    /** Entry id (D15). */
    uid?: string;
    name?: string;
    originalName?: string;
    /** null/undefined = keep the current keys. */
    triggers?: string[] | null;
    content?: string;
    constant?: boolean;
    patches?: LbPatch[];
    outlet?: boolean;
    outlet_name?: string;
    position?: number;
    group?: string;
}
