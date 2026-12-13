# Finibara MCP

Use the `finibara_canvas` tool to read and edit a Finibara design JSON file. Point the server at one file (CLI argument or FINIBARA_FILE); it re-reads the file on every call and writes atomically after mutations, so treat the file as the source of truth and never edit it by hand while the server runs.

Actions: `get` (whole document or one frameId), `list_frames`, `add_frame`, `add_element` (needs frameId and type: text, box, button, image, shape), `update_element` (needs elId), `delete_element`, `export_frame` (format html or svelte), `add_comment` (needs frameId and text).

Workflow: call `get` before `update_element`. Elements are real HTML/CSS records: style fields such as fill, color, fontSize, radius and text map directly to CSS. Prefer `export_frame` to verify what a frame renders as before assuming layout support. Coordinates are CSS pixels: frames live on the canvas, elements live in frame space.
