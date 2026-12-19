"""Prevent shipping tracked files or paths with the retired client brand."""
import subprocess
import unittest


class BrandingCleanupTests(unittest.TestCase):
    def test_retired_brand_is_absent_from_paths_and_text(self):
        # Split the token so this guard does not itself contain the retired brand.
        needle = ("void" + "gram").casefold()
        paths = subprocess.check_output(
            ["git", "ls-files", "--cached", "--others", "--exclude-standard"], text=True
        ).splitlines()
        offenders = [path for path in paths if needle in path.casefold()]
        grep = subprocess.run(
            ["git", "grep", "-n", "-i", needle], text=True, capture_output=True
        )
        if grep.returncode == 0:
            offenders.extend(grep.stdout.splitlines())
        elif grep.returncode != 1:
            self.fail(grep.stderr or "git grep failed")
        self.assertEqual([], offenders, "Retired-brand references remain:\n" + "\n".join(offenders))


if __name__ == "__main__":
    unittest.main()
