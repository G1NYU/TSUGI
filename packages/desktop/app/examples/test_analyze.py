import unittest
from analyze import summarize


def row(i, phase, at=0, **extra):
    fields = dict(id=i, phase=phase, at_us=at, peer="-", peer_at_us="-", started_us="-",
                  main_us="-", json_us="-", base64_us="-", png_us="-", stream_us="-", valid="-")
    fields.update(extra)
    return "runner prefix WATCH_RESTORE_STAGE " + " ".join(f"{key}={value}" for key, value in fields.items())


def case(join=True):
    timings = []
    physical = []
    for k in range(5):
        a, b = 2*k+1, 2*k+2
        timings.append(row(a, "Prepare"))
        cap = row(a, "Fast", 220000, started_us=1000, main_us=101000, json_us=2000,
                  png_us=8000, base64_us=1000, valid="true")
        if not join:
            timings.append(cap)
        timings += [row(b, "Request"),
                    row(b, "JoinPending" if join else "Cached", at=100, peer=a,
                        peer_at_us=32100 if join else 250100),
                    row(b, "Surface", at=91000 if join else 8000, main_us=8000),
                    row(b, "Forward", at=92000 if join else 9000, main_us=1000)]
        if join:
            timings.append(cap)
        physical.append(dict(phase=f"{k}-04-restore-windowed", guardObserved=True,
                             inputToLivePaintMs=425+k if join else 250+k))
    return "\n".join(timings), physical


class TimingTests(unittest.TestCase):
    def test_pending_uses_callback_start_and_duration_not_log_timestamp(self):
        log, physical = case()
        result = summarize(log, physical, "JoinPending")
        self.assertEqual(result["native_samples"][0]["callback_after_request_ms"], 70)
        self.assertEqual(result["native_samples"][0]["request_to_cover_start_ms"], 83)
        self.assertEqual(result["physical_live_median_ms"], 427)

    def test_cached_is_not_treated_as_fresh_wait(self):
        log, physical = case(False)
        result = summarize(log, physical, "Cached")
        self.assertEqual(result["native_samples"][0]["callback_after_request_ms"], 0)
        self.assertEqual(result["physical_live_median_ms"], 252)

    def test_rejects_bad_witnesses_or_unlinked_previews(self):
        log, physical = case()
        physical[0]["guardObserved"] = False
        with self.assertRaisesRegex(ValueError, "opaque cover"):
            summarize(log, physical, "JoinPending")
        physical[0]["guardObserved"] = True
        with self.assertRaisesRegex(ValueError, "linked native preview"):
            summarize(log.replace("peer=1 ", "peer=99 "), physical, "JoinPending")
        with self.assertRaisesRegex(ValueError, "unique start"):
            summarize(log + "\n" + log, physical, "JoinPending")

    def test_rejects_budget_and_incomplete_arms(self):
        log, physical = case()
        with self.assertRaisesRegex(ValueError, "budget"):
            summarize(log + "\n" + row(2, "Budget", 90000), physical, "JoinPending")
        with self.assertRaisesRegex(ValueError, "five"):
            summarize(log, physical[:4], "JoinPending")


if __name__ == "__main__":
    unittest.main()
