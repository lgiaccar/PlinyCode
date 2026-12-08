# Suggested next prompts

PlinyCode Desktop and the VS Code / Cursor extension suggest useful next prompts after a completed turn.
Up to three choices appear one at a time as gray placeholder text when the composer is empty.

- Press **Left/Right** to cycle through the choices; the hint shows your position. Cycling makes no model requests.
- In Desktop, press **Up** in the empty composer to recall prompts sent in the current chat. Press **Down** to move back through those prompts and return to the suggestions.
- Press **Tab** to copy the selected suggestion into the draft. It remains editable; **Enter** sends it.
- Press **Esc**, type your own prompt, or switch chats to dismiss it. Modified arrow/Tab keys and IME input retain their usual behavior.
- The prompt wand shows **Suggest prompt** when the composer is empty and **Generate alternatives** when choices are visible.
  Click it to request fresh suggestions, including after dismissing them. In Desktop, open **Tools → Suggest prompt**
  for a first message in a new chat or a follow-up during a run or after it stops. With a draft, choose **Improve prompt**.
- **Generating…**, **No useful follow-up found.**, and **Couldn’t generate—retry.** distinguish a pending request,
  a deliberate lack of useful next steps, and a failure. The button is disabled while generating; it can retry afterward.
- Suggestions never replace a draft, attachments or quoted context. Automatic suggestions appear only after a completed reply.
  Late responses are discarded when you edit or leave the chat.

Suggestions use one separate, tool-free request through Pliny for all choices, with bounded recent user and
assistant text (up to six messages, 2,000 characters each). Tool results and attached file contents are excluded.
Desktop uses the same free model as Improve prompt; the extension uses the router's `commit` utility model.
Desktop allows 20 seconds for a response. The extension allows 12 seconds. Both keep up to three distinct,
single-line choices, including prompts that reference inline code. A malformed entry can be skipped while other
usable choices are displayed. Both use a bounded in-memory cache per completed turn. Successful and deliberately
empty results are cached; failures are not. Clicking the wand bypasses that cache and asks for fresh alternatives.
The model may return fewer than three choices, including none, when no useful follow-up exists.

Suggestions are not stored in chat history or sent to the agent until you accept and send one. They grant no tool permissions.
