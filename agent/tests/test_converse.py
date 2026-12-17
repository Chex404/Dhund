import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import converse  # noqa: E402
import tools  # noqa: E402


class FakeBedrock:
    """Asks for one tool, then answers with the tool's number."""
    def __init__(self):
        self.calls = []

    def converse(self, **kw):
        self.calls.append(kw)
        if len(self.calls) == 1:
            return {"stopReason": "tool_use", "output": {"message": {"role": "assistant", "content": [
                {"text": "<thinking>check speed</thinking>"},
                {"toolUse": {"toolUseId": "t1", "name": "safe_speed", "input": {"visibility_m": 50}}}]}}}
        result = kw["messages"][-1]["content"][0]["toolResult"]["content"][0]["json"]
        return {"stopReason": "end_turn", "output": {"message": {"role": "assistant", "content": [
            {"text": f"<thinking>ok</thinking>Slow to {result['speed_kmh']}."}]}}}


class ConverseTest(unittest.TestCase):
    def test_tool_loop(self):
        fake = FakeBedrock()
        converse._client = fake
        self.assertEqual(converse.run("How fast in 50 m fog?", "sys", tools.ALL_TOOLS), "Slow to 20.")
        self.assertEqual(fake.calls[0]["modelId"], "amazon.nova-micro-v1:0")
        names = [t["toolSpec"]["name"] for t in fake.calls[0]["toolConfig"]["tools"]]
        self.assertIn("get_visibility", names)

    def test_spec_required(self):
        spec = converse.tool_spec(tools.get_visibility)["toolSpec"]
        self.assertEqual(spec["inputSchema"]["json"]["required"], ["place"])


if __name__ == "__main__":
    unittest.main()
