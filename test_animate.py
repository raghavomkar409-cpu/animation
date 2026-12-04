import unittest

from animate import AnimationError, build_document


class BuildDocumentTests(unittest.TestCase):
    def setUp(self):
        self.data = {
            "title": "Orbiting dots",
            "svg": '<svg viewBox="0 0 100 100"><circle class="dot" cx="50" cy="50" r="8"/></svg>',
            "css": ".dot { fill: cyan; animation: pulse 2s infinite; } "
                   "@keyframes pulse { 50% { transform: scale(1.5); } }",
        }

    def test_builds_standalone_html(self):
        document = build_document(self.data)
        self.assertIn("<title>Orbiting dots</title>", document)
        self.assertIn("<svg", document)
        self.assertIn("@keyframes pulse", document)

    def test_escapes_title(self):
        data = {**self.data, "title": "<script>alert(1)</script>"}
        document = build_document(data)
        self.assertIn("&lt;script&gt;", document)
        self.assertNotIn("<title><script>", document)

    def test_rejects_script_elements(self):
        data = {**self.data, "svg": "<svg><script>alert(1)</script></svg>"}
        with self.assertRaisesRegex(AnimationError, "Unsupported SVG element"):
            build_document(data)

    def test_rejects_external_css_resources(self):
        data = {**self.data, "css": ".dot { background: url(https://example.com/x); }"}
        with self.assertRaisesRegex(AnimationError, "unsafe"):
            build_document(data)

    def test_rejects_event_attributes(self):
        data = {**self.data, "svg": '<svg><circle onload="alert(1)"/></svg>'}
        with self.assertRaisesRegex(AnimationError, "Unsupported SVG attribute"):
            build_document(data)

    def test_accepts_standard_svg_namespace(self):
        data = {
            **self.data,
            "svg": '<svg xmlns="http://www.w3.org/2000/svg"><circle r="8"/></svg>',
        }
        self.assertIn("xmlns=", build_document(data))

    def test_rejects_encoded_external_css_reference(self):
        data = {**self.data, "css": ".dot { background: image-set('https://example.com/a'); }"}
        with self.assertRaisesRegex(AnimationError, "unsafe"):
            build_document(data)


if __name__ == "__main__":
    unittest.main()
