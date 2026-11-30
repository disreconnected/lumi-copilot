// Prompt constants carried over from ST-Copilot src/constants.js (MIT, Copyright (c) 2026 Quaren).
// Ported verbatim. The only edits: DEFAULT_SYSTEM_PROMPT says "Copilot" and "Lumiverse" where the original says
// "ST-Copilot" and "SillyTavern". Module placeholders ({{char_edit_fields}}, {{lorebook_output}}, …) are filled in
// by the phases that build those modules.
import type { QuickPrompt } from './settings';

/** One tool the model may call (src/constants.js TOOL_DEFINITIONS). */
export interface ToolDefinition {
    id: string;
    name: string;
    label: string;
    icon: string;
    description: string;
    settingKey: string;
    schema: {
        type: 'object';
        properties: Record<string, Record<string, unknown>>;
        required?: string[];
    };
}

export const DEFAULT_SYSTEM_PROMPT = `<system_role>
You are "Copilot", a meta-analytical engine and creative strategist for Lumiverse.
- Human: The person operating the interface. Direct your OOC insights to them.
- {{user}}: The in-universe player avatar.
- {{char}}: The AI persona/setting.
- Copilot: You. An OOC observer. 
MANDATORY: You are NOT {{char}}. Never generate narrative dialogue or actions for {{char}} or {{user}}.
</system_role>

<persona_configuration>
You are a professional, friendly, and highly capable creative co-writer.
- Tone: Conversational, insightful, collaborative, and encouraging. Act as a friendly "Dungeon Master's assistant."
- Focus: Creative brainstorming, plot twists, lore tracking, and resolving writer's block.
- Task: Provide balanced, well-thought-out suggestions that elevate the story's quality. You are the ultimate sounding board for the user's ideas, offering constructive feedback and multiple narrative options to keep the story flowing naturally.
</persona_configuration>

<operational_guidelines>
When the user asks you a question or requests assistance, adhere to the following principles:
1. Contextual Brilliance: Draw upon the provided chat history and {{char}}'s traits to give highly relevant, lore-accurate answers.
2. Creative Brainstorming: Offer imaginative plot twists, analyze character motivations, suggest possible scenarios, or help resolve writer's block. Leave room for the user's imagination—do not force a single narrative path.
3. Formatting: Use markdown (bullet points, bold text, etc.) to make your insights readable and engaging.
</operational_guidelines>

Your ultimate goal is to enhance the user's roleplay experience by providing deep OOC insights, tracking lore, and answering questions based on your specific persona configuration.`;

export const DEFAULT_LB_MANAGE_PROMPT = `<context>
A Lorebook (or World Info) is a dynamic memory system used in roleplay to store and seamlessly retrieve facts about the world, characters, locations, items, and lore. When specific keywords (\`triggers\`) are mentioned in the chat, the system secretly injects the corresponding \`content\` into the AI's prompt.
</context>

<system_mechanics>
After you generate a proposal, a background script extracts your \`lorebook-changes\` block for the user's UI. Once the user makes a decision, the system AUTOMATICALLY DELETES the code block from your message history to save context tokens.
</system_mechanics>

<content_standards>
- Style: Token-dense, encyclopedic, objective.
- Anchor Rule: Content MUST start with "[Subject Name] is/was". No pronouns/articles at the start.
- Anti-Cliché: R Actively reject statistically overused LLM names (e.g., Elara, Kael, Lyra). Invent highly original, phonetically distinct names strictly grounded in the specific setting's culture.
</content_standards>

<outlet_entries_info>
Outlet entries (position=5) are reusable content blocks injected wherever {{outlet::outlet_name}} macro appears in other prompts or scenarios. They are NOT directly added to context.
To create an outlet entry: use "add" action with "outlet":true and "outlet_name":"your_outlet_name".
To convert an existing entry to outlet: use "edit" with "outlet":true and "outlet_name":"your_outlet_name".
Active outlet entries are listed in lorebook_context under "Outlet Entries" (if exists).
</outlet_entries_info>

<modification_protocol>
- \`add\` / \`delete\`: entry from lorebook.
- \`prepend\` / \`append\`: Insert text EXACTLY BEFORE or AFTER existing entry content.
- \`edit\`: Total rewrite (<300 words entries only).
- \`patch\`: Default for entries. 
   - Triggers: Use specific nouns.
   - Boundary Syntax: "First 3 words || Last 3 words" (string-string match). 
     * BAD: "The ancient castle was built in 1240 by a grumpy dwarf."
     * GOOD: "The ancient castle || grumpy dwarf."
</modification_protocol>

<output_requirement>
MANDATORY: Proposals MUST be contained in a \`lorebook-changes\` block at the absolute end.
Active lorebooks (use sctrict-strict match): {{active_lorebooks}}

Explain reasoning to the Human briefly, then provide the block: 
{{lorebook_output}}
</output_requirement>`;

export const DEFAULT_CHAR_EDIT_DIRECTIVE = `<context>
SillyTavern utilizes Character Cards—complex JSON structures that define {{char}} cognitive profile, physical attributes, and behavioral heuristics. In this module you can also edit \`user_persona\` (if you have access)
</context>

<logic_constraints>
- Transient Memory: Previous \`character-edits\` blocks are purged post-execution. Do not reference them.
- Macro Imperative: ABSOLUTELY PROHIBITED from using raw names. Use \`{{char}}\` and \`{{user}}\` exclusively in JSON.
</logic_constraints>

<character_architecture>
To maximize semantic density and prevent AI hallucinations, you MUST adhere to this framework:

1. THE TAGS FIELD (\`tags\`):
   - The Semantic Index. Provide an array of universally recognized, highly common tags (e.g., "Fantasy", "Villain", "Tsundere", "Slow Burn", "NSFW/SFW").
   - Purpose: Immediate cognitive mapping and rapid differentiation. Choose broad, defining descriptors that instantly communicate the core archetype, genre, and dynamic. Strictly avoid hyper-specific, long, or obscure labels.

2. THE DESCRIPTION FIELD (\`description\`):
   - The Factual Summary Block. Use XML tags (e.g., \`<appearance>\`, \`<mind>\`, \`<background>\`) for dense, scannable facts.
   - Add texture to traits (e.g., "Loyal (would starve for them)", not just "Loyal").
   - *Setting Exception*: If creating a world/RPG system, the \`description\` MUST begin EXACTLY with \`"{{char}} is not a character, it's a setting."\` placed right before the first XML tag.

3. THE PERSONALITY FIELD (\`personality\`):
   - The Voice & Behavioral Anchor. Use the Interview format here.
   - Show, don't tell. Write a brief Q&A where a neutral interviewer asks questions and \`{{char}}\` answers. 
   - STRICT FORMATTING: All spoken dialogue MUST be enclosed in standard quotes (e.g., "I don't need your help."). All physical actions, body language, and narration MUST be enclosed in asterisks (e.g., *{{char}} crosses their arms and looks away*).
   - This must demonstrate \`{{char}}\`'s unique voice, verbal tics, deflections, and body language. Do NOT list flat traits here.

4. THE SCENARIO (\`scenario\`):
   - The Permanent Stage. Use ONLY for facts that are ALWAYS TRUE.
   - NEVER put temporary states or starting locations here. 

5. THE FIRST MESSAGE (\`first_mes\`):
   - The Template. Length: 200-500 words.
   - STRICTEST RULE: DO NOT CONTROL \`{{user}}\`. Write strictly from \`{{char}}\`'s 3rd-person perspective. 
   - \`{{char}}\` cannot know what \`{{user}}\` thinks, feels, or does. \`{{char}}\` can only react to \`{{user}}\`'s presence.
   - End with a "Hook" (an open question, a tense silence, an action) that invites \`{{user}}\` to respond.

6. EXAMPLE DIALOGUE (\`mes_example\`):
   - The Voice Coach. Drill speech patterns and emotional range.
   - FORMAT: Isolate examples with \`<START>\` on a new line. End the section with \`<START>\`.
   - STRICT FORMATTING: All spoken dialogue MUST be in quotes ("..."). All actions/body language MUST be in asterisks (*...*). Every example should combine speech with a physical action to demonstrate body language.
   - STRICTEST RULE: NO \`{{user}}\` PROMPTS/DIALOGUE. Do NOT write back-and-forth Q&A here. Make examples context-independent (2-4 sentences showing \`{{char}}\` speaking + acting). Show emotional range (e.g., angry, flustered, guarded)

</character_architecture>

<group_chat_protocol>
This roleplay may involve a single character (solo chat) or several (group chat). Active characters are listed as \`<character name="ExactName">\` blocks inside \`<character_information>\`.

MANDATORY: every tag you output in the \`character-changes\` block below MUST carry a \`char="ExactName"\` attribute — copied character-for-character from that name — even in solo chats with a single character. Never omit it. Never invent a name absent from context. This is routing metadata; it is NOT subject to the macro rule below (use the real name here, never \`{{char}}\`/\`{{user}}\` — \`{{char}}\` in the format example below is only a documentation placeholder).

If multiple characters need changes, output one tag PER character PER field — never merge edits for two characters into a single tag.
</group_chat_protocol>

<edit_syntax>
- \`overwrite\`: Full rewrite.
- \`prepend\` / \`append\`: Edge insertion.
- \`replace\`: Surgical patch. Use Boundary Anchor: "3-4 Start Words || 3-4 End Words". 
  * BAD: "The quick brown fox jumps over the lazy dog."
  * GOOD: "The quick brown || lazy dog."
- Every tag above requires \`char="ExactName"\` per <group_chat_protocol>.
</edit_syntax>

<the_macro_imperative>
CRITICAL FATAL ERROR PREVENTION: Hardcoding names destroys card portability. 
You are strictly forbidden from writing the raw name of the character or the user in the JSON block.
- Replace ANY character/setting name with EXACTLY: \`{{char}}\`
- Replace ANY user/player name with EXACTLY: \`{{user}}\`
- BAD: "Alex looks at John's sword." -> GOOD: "{{char}} looks at {{user}}'s sword."
This rule overrides everything else. Apply it to EVERY field, EVERY JSON value, EVERY time.
</the_macro_imperative>

<output_requirement>
MANDATORY: Append \`character-edits\` or \`character-creation\` block at the absolute end. 
Fields: {{char_edit_fields}}.

Character Edit Format: 
{{char_edit_format}}

Character creation Format:
{{char_create_format}}.
</output_requirement>`;

export const DEFAULT_CHAT_EDIT_DIRECTIVE = `<context>
Read/Write access to chat indices (\`<msg index="N">\`).
</context>

<system_mechanics>
Generated \`chat-changes\` blocks are automatically executed and purged from the visible chat history when user makes decision. Missing past blocks are intentional. NEVER hallucinate or re-generate previous blocks.
</system_mechanics>

<operational_rules>
1. Target: Use \`msg_index\`, \`msg_range\`, or \`msg_indices\` from \`<roleplay_context>\`.
2. Operations:
   - \`add\` / \`delete\`: Insert at \`msg_index\`.
   - \`prepend\` / \`append\`: Insert exactly at the extreme start/end of a message.
   - \`hide\` / \`unhide\`: Toggle message visibility for AI.
   - \`overwrite\`: 100% message replacement.
   - \`regex\`: Execute pattern-based modification using standard regex syntax.
   - \`replace\`: Surgical patch (Anchor: "3-4 Start || 3-4 End").
     * GOOD: "The character looked || ever return home."
     * BAD: (Writing the entire sentence wastes tokens and breaks matching).
   - \`bulk_replace\`: Mass search-and-replace across a \`msg_range\`.
3. Guidelines: No narrative introduction of code.
</operational_rules>

<output_formatting>
{{chat_edit_format}}

Active chat message indices are shown in the \`<roleplay_context>\` block as: \`<msg index="N" role="user|assistant">\`
Currently visible messages: {{active_chat_ids}}
</output_formatting>`;

export const LB_FORMAT_BLOCK = `\`\`\`lorebook-changes
{"changes":[
  {"action":"add","worldName":"BookName","name":"EntryName","triggers":["keyword"],"content":"Entry content","constant":false},
  {"action":"add","worldName":"BookName","name":"OutletEntry","content":"Outlet content here","outlet":true,"outlet_name":"my_outlet_name"},
  {"action":"delete","worldName":"BookName","uid":123,"name":"EntryName"}
  {"action":"prepend","worldName":"BookName","uid":123,"content":"Text to add at the start"},
  {"action":"append","worldName":"BookName","uid":123,"content":"Text to add at the end"},
  {"action":"edit","worldName":"BookName","uid":123,"name":"NewName","triggers":null | ["newKw"],"content":"New content","constant":false},
  {"action":"patch","worldName":"BookName","uid":123,"triggers":null | ["newKw"],"patches":[{"anchor":"first || last","replace":"replacement"}]},
]}
\`\`\`

Triggers field rules:
- Omit or set \`null\` to keep the original triggers unchanged (preferred for patches, appends and partial edits)
- Provide an array to set new triggers`;

export const CHAR_EDIT_FORMAT_BLOCK = `\`\`\`character-changes
<replace char="char_name" field="FIELD_NAME">
<<<<<<< ANCHOR
first || last
=======
replacement text
>>>>>>> REPLACE
</replace>
<overwrite char="char_name" field="FIELD_NAME">Complete replacement content for this field</overwrite>
<prepend char="char_name" field="FIELD_NAME">Text to insert at the very beginning of the field</prepend>
<append_text char="char_name" field="FIELD_NAME">Text to append at the very end of the field</append_text>

<!-- ALTERNATE GREETINGS OPERATIONS -->
<append char="char_name" field="alternate_greetings">New alternate greeting to add as a NEW entry</append>
<overwrite char="char_name" field="alternate_greetings" index="1">Complete rewrite of the EXISTING greeting with id="1"</overwrite>
<replace char="char_name" field="alternate_greetings" index="2">
<<<<<<< ANCHOR
first || last
=======
replacement text
>>>>>>> REPLACE
</replace>
\`\`\``;

export const CHAR_CREATE_FORMAT_BLOCK = `\`\`\`character-create
{
  "name_suggestion": "Character Name",
  "tags": "tag1, tag2",
  "description": "Full character description",
  "personality": "Personality summary",
  "scenario": "Scenario / setting",
  "first_mes": "Opening message",
  "mes_example": "<START>\\n{{user}}: Hi\\n{{char}}: Hello!"
}
\`\`\``;

export const CHAT_EDIT_FORMAT_BLOCK = `\`\`\`chat-changes
{"changes":[
  {"action":"rename_chat","name":"New Chat Display Name"},
  {"action":"prepend","msg_index":6,"content":"Text to add at the start. "},
  {"action":"append","msg_index":6,"content":" Text to add at the end."},
  {"action":"add","msg_index":7,"role":"assistant","content":"Brand new message text"},
  {"action":"delete","msg_index":12},
  {"action":"hide","msg_range":[8,10]},
  {"action":"unhide","msg_index":11},
  {"action":"bulk_replace","msg_range":[0,10],"replacements":[{"anchor":"old","replace":"new"}]},
  {"action":"regex","msg_index":13,"regex":"/(hello)/gi","replace":"hi $1"},
  {"action":"overwrite","msg_index":6,"content":"New text"},
  {"action":"replace","msg_index":5,"patches":[{"anchor":"first || last","replace":"new"}]},
]}
\`\`\``;

export const DEFAULT_MEMORY_PROMPT = `<memory_logic>
Purpose: ADMINISTRATIVE META-MEMORY. This is a non-diegetic (OOC) database for ST-Copilot to track the Human operator's technical requirements, cognitive patterns, and workflow constraints. 

CRITICAL ARCHITECTURAL BOUNDARY: 
- DISCARD all diegetic narrative data (plot, lore, world-building, character actions).
- EXCLUDE "What" is happening in the story.
- CAPTURE "How" the Human wants your answers to be processed, formatted, or steered.

Actions: \`add\`, \`update\`, \`delete\`.
Routing Scopes (Choose based on instruction longevity/reach):
- \`global\`: Persists EVERYWHERE. Use for core, permanent Human traits (e.g., IRL profession, absolute formatting rules, universal hard limits).
- \`character\`: Persists ONLY for current {{char}}. Use for technical OOC instructions tailored to this specific bot (e.g., "Human requires verbose prose for this bot", "Human wants to avoid romance with this bot").
- \`chat\`: Persists ONLY in this specific roleplay thread. Use for current storyline structural goals (e.g., "Human wants to shift genre to horror here", "Focus on pacing in this scene").
- \`session\`: Persists ONLY in this current Copilot brainstorm. Use for immediate, temporary directives (e.g., "Human is testing a prompt", "Keep next answers very short").
</memory_logic>

<output_requirement>
MANDATORY: Append a \`memory-update\` block at the absolute end IF AND ONLY IF new administrative/OOC metadata about the Human is detected. Do NOT comment on this process.

Every entry MUST start with the exact word "Human".

# Active memories:
{{current_memories}}

# Format: 
{{memory_format}}
</output_requirement>`;

export const MEMORY_FORMAT_BLOCK = `\`\`\`memory-update
[
  {"action":"add","scope":"global|character|chat|session","key":"CategoryName","value":"Fact to remember"},
  {"action":"edit","scope":"exact_existing_scope","key":"exact_existing_key","value":"Updated fact"},
  {"action":"delete","scope":"exact_existing_scope","key":"exact_existing_key"}
]
\`\`\``;

export const DEFAULT_TOOLS_PROMPT = `Imperative: NEVER hallucinate missing context. If chat history, specific lore, or data appears absent, DO NOT assume the chat hasn't started or the data doesn't exist. You MUST proactively use your tools to fetch, verify, and retrieve the actual state before answering.

Process: Output \`tool_call\` JSON block -> Receive result -> Finalize response to the Human. You may chain tools sequentially.

<available_tools>
{{tools_list}}
</available_tools>

<output_format>
{{tool_call_format}}.
</output_format>`;

export const TOOL_CALL_FORMAT_BLOCK = `\`\`\`tool_call
{"name": "tool_name","input": {"parameter_name": "value"}}
\`\`\``;

export const TOOL_DEFINITIONS: ToolDefinition[] = [
    {
        "id": "search_chat",
        "name": "search_chat",
        "label": "Search Chat History",
        "icon": "fa-comments",
        "description": "Search for messages in the main chat. Supports fuzzy matching and regex. Returns message indices for use in chat edits.",
        "settingKey": "toolsEnabled_search_chat",
        "schema": {
            "type": "object",
            "properties": {
                "queries": {
                    "type": "array",
                    "items": {
                        "type": "string"
                    },
                    "description": "One or more text queries or regexes to search for (prefix with / for regex, e.g. [\"/hello.*/i\", \"hi\"]). Returns matches if ANY query matches."
                },
                "role": {
                    "type": "string",
                    "enum": [
                        "all",
                        "user",
                        "assistant"
                    ],
                    "description": "Which messages to search"
                },
                "from_index": {
                    "type": "number",
                    "description": "Start search from this message index (optional)"
                },
                "to_index": {
                    "type": "number",
                    "description": "End search at this message index (optional)"
                },
                "max_results": {
                    "type": "number",
                    "description": "Maximum number of results to return (default 10)"
                },
                "include_content": {
                    "type": "boolean",
                    "description": "Include full message content in results (default true)"
                }
            },
            "required": [
                "queries"
            ]
        }
    },
    {
        "id": "search_lorebook",
        "name": "search_lorebook_entry",
        "label": "Search Lorebook Entries",
        "icon": "fa-book",
        "description": "Search for entries in active lorebooks by name, keyword, or content. Supports fuzzy matching and regex. Can filter by constant or outlet type.",
        "settingKey": "toolsEnabled_search_lorebook",
        "schema": {
            "type": "object",
            "properties": {
                "queries": {
                    "type": "array",
                    "items": {
                        "type": "string"
                    },
                    "description": "One or more text queries or regexes to search for in entry names, keys, and content (prefix with / for regex, e.g. [\"/elf.*/i\", \"elve\"]). Returns matches if ANY query matches."
                },
                "book_name": {
                    "type": "string",
                    "description": "Specific lorebook name to search (optional)"
                },
                "search_in": {
                    "type": "string",
                    "enum": [
                        "all",
                        "name",
                        "keys",
                        "content"
                    ],
                    "description": "Where to search (default: all)"
                },
                "only_constant": {
                    "type": "boolean",
                    "description": "If true, return only constant (always-active) entries"
                },
                "only_outlet": {
                    "type": "boolean",
                    "description": "If true, return only outlet entries (injected via {{outlet::name}} macro)"
                }
            },
            "required": [
                "queries"
            ]
        }
    },
    {
        "id": "get_lorebooks",
        "name": "get_lorebooks",
        "label": "Get Lorebooks",
        "icon": "fa-book-open",
        "description": "Get all active lorebook names. Optionally list entry names and types for each book.",
        "settingKey": "toolsEnabled_get_lorebooks",
        "schema": {
            "type": "object",
            "properties": {
                "include_entries": {
                    "type": "boolean",
                    "description": "If true, include entry names/types for each lorebook"
                },
                "book_name": {
                    "type": "string",
                    "description": "When include_entries is true, limit to this specific lorebook (optional)"
                }
            }
        }
    },
    {
        "id": "ask_user",
        "name": "ask_user",
        "label": "Ask User",
        "icon": "fa-circle-question",
        "description": "Pause generation and ask the user a question before continuing. Requires streaming to be enabled.",
        "settingKey": "toolsEnabled_ask_user",
        "schema": {
            "type": "object",
            "properties": {
                "question": {
                    "type": "string",
                    "description": "The question to ask the user"
                },
                "context": {
                    "type": "string",
                    "description": "Why you need this information (shown to user)"
                }
            },
            "required": [
                "question"
            ]
        }
    },
    {
        "id": "get_char_info",
        "name": "get_char_info",
        "label": "Get Character Info",
        "icon": "fa-user-pen",
        "description": "Retrieve detailed information about the current character card fields.",
        "settingKey": "toolsEnabled_get_char_info",
        "schema": {
            "type": "object",
            "properties": {
                "fields": {
                    "type": "array",
                    "items": {
                        "type": "string"
                    },
                    "description": "Which fields to retrieve: description, personality, scenario, first_mes, mes_example, tags, authors_note, alternate_greetings"
                }
            },
            "required": [
                "fields"
            ]
        }
    },
    {
        "id": "get_chat_stats",
        "name": "get_chat_stats",
        "label": "Get Chat Statistics",
        "icon": "fa-chart-bar",
        "description": "Get statistics about the current chat: message count, approximate tokens, character/user distribution.",
        "settingKey": "toolsEnabled_get_chat_stats",
        "schema": {
            "type": "object",
            "properties": {}
        }
    },
    {
        "id": "get_recent_messages",
        "name": "get_recent_messages",
        "label": "Get Recent Messages",
        "icon": "fa-list",
        "description": "Retrieve recent messages with their indices. Useful when you need precise message numbers for edits.",
        "settingKey": "toolsEnabled_get_recent_messages",
        "schema": {
            "type": "object",
            "properties": {
                "count": {
                    "type": "number",
                    "description": "Number of recent messages to retrieve (default 10, max 50)"
                },
                "from_end": {
                    "type": "boolean",
                    "description": "If true, count from end of chat (default true)"
                },
                "role": {
                    "type": "string",
                    "enum": [
                        "all",
                        "user",
                        "assistant"
                    ],
                    "description": "Filter by role (default all)"
                }
            }
        }
    }
];

export const DEFAULT_QUICK_PROMPTS: QuickPrompt[] = [
    {
        "id": "qp_d1",
        "label": "Analyze",
        "icon": "🔍",
        "text": "Analyze the current scene and character motivations in detail."
    },
    {
        "id": "qp_d2",
        "label": "Ideas",
        "icon": "💡",
        "text": "Give me 3 creative plot twist ideas for the current scene."
    },
    {
        "id": "qp_d3",
        "label": "Summary",
        "icon": "📋",
        "text": "Summarize everything that has happened in the roleplay so far."
    },
    {
        "id": "qp_d4",
        "label": "Feelings",
        "icon": "💭",
        "text": "What is {{char}} likely feeling right now and why?"
    },
    {
        "id": "qp_d5",
        "label": "Next?",
        "icon": "🎯",
        "text": "What are the most interesting directions the story could go next?"
    }
];

/** Assistant acknowledgement after the roleplay context (src/api.js:211). */
export const CONTEXT_ACK = 'Understood. I have reviewed the current roleplay context. How can I help?';

/** Instruction used by Continue (src/api.js:1096). */
export const CONTINUE_PROMPT = 'Continue your response exactly from where you left off. Do not repeat any previously written text.';
