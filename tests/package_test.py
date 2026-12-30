"""Exercise source package completeness, reproducibility and stale-file detection."""
import importlib.util
import json
import subprocess
import sys
from pathlib import Path
import tempfile
import unittest
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location('package_source', ROOT / 'scripts/package-source.py')
package = importlib.util.module_from_spec(spec)
spec.loader.exec_module(package)
install_spec = importlib.util.spec_from_file_location('package_release', ROOT / 'scripts/package-release.py')
install = importlib.util.module_from_spec(install_spec)
install_spec.loader.exec_module(install)
notes_spec = importlib.util.spec_from_file_location('release_notes', ROOT / 'scripts/release-notes.py')
notes = importlib.util.module_from_spec(notes_spec)
notes_spec.loader.exec_module(notes)


class SourcePackageTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.version = json.loads((ROOT / 'package.json').read_text())['version']
        for name, content in package.source_entries(ROOT).items():
            target = self.root / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(content)
        self.installation = install.package_installation(self.root, self.version)
        self.source = self.root / f'artifacts/exhloj-{self.version}-source.zip'

    def test_complete_reproducible_source_excludes_generated_installation(self):
        # Generated outputs and local repository metadata do not belong in the source ZIP.
        for name in ('tests/output/private.txt', 'release/exhloj-0.0.0.zip', '.git/config', 'VERSION.txt', 'SHA256SUMS'):
            target = self.root / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text('excluded')
        package.stage(self.root)
        first = self.source.read_bytes()
        package.stage(self.root)
        self.assertEqual(first, self.source.read_bytes())
        package.stage(self.root, True)
        with ZipFile(self.source) as archive:
            names = archive.namelist()
            for name in package.REQUIRED:
                self.assertIn(name, names)
            self.assertFalse(any(name.startswith('release/') for name in names))
            self.assertNotIn('VERSION.txt', names)
            self.assertNotIn('SHA256SUMS', names)
            self.assertNotIn('tests/output/private.txt', names)
            self.assertNotIn('.git/config', names)

    def test_missing_workflow_is_rejected(self):
        (self.root / '.github/workflows/release.yml').unlink()
        with self.assertRaisesRegex(ValueError, 'Missing required'):
            package.stage(self.root)

    def test_release_directory_keeps_only_the_current_installation(self):
        obsolete = self.root / 'release/exhloj-0.0.0.zip'
        obsolete.write_bytes(b'old installation')
        command = [sys.executable, 'scripts/package-release.py']
        checked = subprocess.run([*command, '--check'], cwd=self.root, capture_output=True, text=True)
        self.assertNotEqual(checked.returncode, 0)
        self.assertIn('Obsolete installation ZIPs', checked.stderr)
        built = subprocess.run(command, cwd=self.root, capture_output=True, text=True)
        self.assertEqual(built.returncode, 0, built.stderr)
        self.assertFalse(obsolete.exists())
        self.assertEqual([p.name for p in (self.root / 'release').glob('*.zip')], [f'exhloj-{self.version}.zip'])

    def test_publish_rejects_a_valid_zip_with_a_different_script(self):
        command = [sys.executable, 'scripts/package-release.py', '--verify-installation', str(self.installation)]
        good = subprocess.run(command, cwd=self.root, capture_output=True, text=True)
        self.assertEqual(good.returncode, 0, good.stderr)
        entries = install.install_entries(self.root, self.version)
        entries[f'exhloj-{self.version}.user.js'] = b'another script'
        with ZipFile(self.installation, 'w') as archive:
            for name, content in entries.items():
                archive.writestr(name, content)
        bad = subprocess.run(command, cwd=self.root, capture_output=True, text=True)
        self.assertNotEqual(bad.returncode, 0)
        self.assertIn(f'stale exhloj-{self.version}.user.js', bad.stderr)

    def test_release_notes_describe_the_current_installation(self):
        text = notes.release_notes(self.root, 'sxmqwq/new-exhloj')
        self.assertIn(f'/releases/download/v{self.version}/exhloj.user.js', text)
        self.assertIn('Tampermonkey', text)
        self.assertIn(f'exhloj-{self.version}-install.zip', text)
        self.assertNotIn('发布到 GitHub', text)
        (self.root / 'CHANGELOG.md').write_text('# No current changes\n')
        with self.assertRaisesRegex(ValueError, 'Missing changelog'):
            notes.release_notes(self.root, 'sxmqwq/new-exhloj')

    def test_stale_source_and_staged_installation_are_rejected(self):
        package.stage(self.root)
        file = self.root / 'src/exhloj.template.js'
        original = file.read_bytes()
        file.write_bytes(original + b'\n// modified\n')
        with self.assertRaisesRegex(ValueError, 'stale'):
            package.stage(self.root, True)
        file.write_bytes(original)
        (self.root / f'artifacts/exhloj-{self.version}.user.js').write_text('stale')
        with self.assertRaisesRegex(ValueError, 'differs'):
            package.stage(self.root, True)


if __name__ == '__main__':
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(SourcePackageTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    output = ROOT / 'tests/output'
    output.mkdir(exist_ok=True)
    (output / 'package-results.json').write_text(json.dumps({
        'version': json.loads((ROOT / 'package.json').read_text())['version'],
        'passed': result.testsRun - len(result.failures) - len(result.errors),
        'failures': [str(test) for test, _ in result.failures + result.errors],
    }, indent=2) + '\n')
    raise SystemExit(not result.wasSuccessful())
