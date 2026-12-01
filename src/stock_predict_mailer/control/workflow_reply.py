"""Display-safe previews for directly connected conversational replies."""
import json
import re
from time import monotonic


FINAL_HEADER = re.compile(r'\s*\{\s*"final"\s*:\s*"')
# Keep escapes and UTF-16 surrogate pairs intact when a provider splits them.
JSON_STRING_TEXT = re.compile(
    r'(?:[^"\\\x00-\x1f]+|\\["\\/bfnrt]|'
    r'\\u[dD][89a-bA-B][0-9a-fA-F]{2}\\u[dD][c-fC-F][0-9a-fA-F]{2}|'
    r'\\u(?![dD][89a-fA-F])[0-9a-fA-F]{4})+'
)


class FinalString:
    """Expose only the string in a ReAct final decision, never tool arguments."""

    def __init__(self):
        self.pending = ""
        self.in_final = False
        self.done = False

    def feed(self, text):
        if self.done:
            return ""
        self.pending += text
        if not self.in_final:
            header = FINAL_HEADER.match(self.pending)
            if not header:
                # Any other first key is a tool decision or an invalid response.
                if len(self.pending) >= 128 or re.match(r'\s*\{\s*"(?!final")[^"]+"', self.pending):
                    self.done = True
                    self.pending = ""
                return ""
            self.in_final = True
            self.pending = self.pending[header.end():]
        match = JSON_STRING_TEXT.match(self.pending)
        result = json.loads('"' + match[0] + '"') if match else ""
        if match:
            self.pending = self.pending[match.end():]
        if self.pending.startswith('"') or len(self.pending) > 12:
            self.done = True
            self.pending = ""
        return result


class ReplyPreview:
    def __init__(self, progress, step, targets):
        self.progress = progress
        self.step = step
        self.targets = targets
        self.size = 0
        self.pending = ""
        self.published = False
        self.last_emit = 0

    def append(self, text):
        text = text[:12_000 - self.size]
        if not text:
            return
        self.size += len(text)
        self.pending += text
        if not self.published or len(self.pending) >= 48 or monotonic() - self.last_emit >= 0.12:
            self.flush()

    def flush(self):
        if not self.pending:
            return
        for node, label in self.targets:
            self.progress.emit("workflow_reply_delta", step=self.step, node=node, label=label, delta=self.pending)
        self.pending = ""
        self.published = True
        self.last_emit = monotonic()

    def reset(self):
        if self.published:
            for node, label in self.targets:
                self.progress.emit("workflow_reply_reset", step=self.step, node=node, label=label)
        self.size = 0
        self.pending = ""
        self.published = False
