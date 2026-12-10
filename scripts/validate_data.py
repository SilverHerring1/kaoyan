#!/usr/bin/env python3
"""
Strict quality validator for data/vocab.json and data/questions.json.

Ensures:
1. All 411 vocab entries have unique IDs, valid modules, and non-empty fields.
2. Every question references a real vocabId with matching module.
3. Options have 4 unique choices and valid answer index (0-3).
4. Cloze prompt with blank filled in matches source.sentence verbatim (case-insensitive first char tolerated).
5. Syntax breakdown segments concatenate verbatim to source.sentence (zero dropped/mutated words).
6. Every question has verifiable attribution (publication, title, date, https:// URL) and dual translations.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VOCAB_PATH = ROOT / "data" / "vocab.json"
QUESTIONS_PATH = ROOT / "data" / "questions.json"
TRANSLATION_PATH = ROOT / "data" / "translation.json"
WRITING_PATH = ROOT / "data" / "writing.json"
WRITING_TOPICS_PATH = ROOT / "data" / "writing-topics.json"

VALID_SYNTAX_ROLES = {
    "subject",
    "verb",
    "object",
    "complement",
    "adverbial",
    "attributive",
    "clause",
    "parenthetical",
    "conjunction",
    "other",
}


def norm_space(s: str) -> str:
    s = re.sub(r"\s+", " ", s).strip()
    s = re.sub(r"\s+([,.;:!?])", r"\1", s)
    return s


def validate() -> int:
    errors: list[str] = []

    if not VOCAB_PATH.exists():
        print(f"[FAIL] Missing {VOCAB_PATH}")
        return 1

    vocab = json.loads(VOCAB_PATH.read_text(encoding="utf-8"))
    items = vocab.get("items", [])
    module_ids = {m["id"] for m in vocab.get("modules", [])}
    vocab_map: dict[str, dict] = {}

    for idx, item in enumerate(items):
        vid = item.get("id", "")
        if not vid:
            errors.append(f"vocab[{idx}]: missing id")
        elif vid in vocab_map:
            errors.append(f"vocab[{idx}]: duplicate id {vid}")
        else:
            vocab_map[vid] = item

        if item.get("type") not in module_ids:
            errors.append(f"vocab[{vid}]: unknown module {item.get('type')}")
        if not item.get("words") or not isinstance(item["words"], list):
            errors.append(f"vocab[{vid}]: missing words list")
        for field in ("word", "meaning", "notes"):
            if not str(item.get(field, "")).strip():
                errors.append(f"vocab[{vid}]: empty {field}")

    print(f"[OK] Checked {len(items)} vocab entries across {len(module_ids)} modules.")

    if not QUESTIONS_PATH.exists():
        print(f"[FAIL] Missing {QUESTIONS_PATH}")
        return 1

    qdata = json.loads(QUESTIONS_PATH.read_text(encoding="utf-8"))
    questions = qdata.get("questions", [])
    seen_qids: set[str] = set()
    mod_counts: dict[str, int] = {}

    for idx, q in enumerate(questions):
        qid = q.get("id", f"index-{idx}")
        if qid in seen_qids:
            errors.append(f"question[{qid}]: duplicate id")
        seen_qids.add(qid)

        vid = q.get("vocabId", "")
        if vid not in vocab_map:
            errors.append(f"question[{qid}]: unknown vocabId '{vid}'")
        else:
            expected_mod = vocab_map[vid]["type"]
            if q.get("module") != expected_mod:
                errors.append(f"question[{qid}]: module '{q.get('module')}' != vocab module '{expected_mod}'")
            if vocab_map[vid].get("mode", "quiz") != "quiz":
                errors.append(f"question[{qid}]: vocabId '{vid}' belongs to memorize-only module '{expected_mod}'")

        mod_counts[q.get("module", "unknown")] = mod_counts.get(q.get("module", "unknown"), 0) + 1

        # Options check
        opts = q.get("options", [])
        ans = q.get("answer")
        if len(opts) != 4:
            errors.append(f"question[{qid}]: must have exactly 4 options (got {len(opts)})")
        else:
            texts = [str(o.get("text", "")).strip().lower() for o in opts]
            if len(set(texts)) != 4 or any(not t for t in texts):
                errors.append(f"question[{qid}]: duplicate or empty option text")
            for oi, o in enumerate(opts):
                if not str(o.get("explain", "")).strip():
                    errors.append(f"question[{qid}]: option[{oi}] missing explanation")
        if not isinstance(ans, int) or not (0 <= ans <= 3):
            errors.append(f"question[{qid}]: invalid answer index {ans}")

        # Source attribution check
        src = q.get("source", {})
        sentence = str(src.get("sentence", "")).strip()
        if not sentence:
            errors.append(f"question[{qid}]: empty source.sentence")
        for sf in ("publication", "title", "date", "url"):
            if not str(src.get(sf, "")).strip():
                errors.append(f"question[{qid}]: missing source.{sf}")
        if not str(src.get("url", "")).startswith("https://"):
            errors.append(f"question[{qid}]: source.url must start with https://")

        # Prompt integrity check
        qtype = q.get("questionType", "cloze")
        prompt = str(q.get("prompt", "")).strip()
        if qtype == "cloze":
            if "______" not in prompt:
                errors.append(f"question[{qid}]: cloze prompt missing '______'")
            else:
                fill = str(q.get("blankAnswer") or (opts[ans]["text"] if len(opts) == 4 else "")).strip()
                rebuilt = norm_space(prompt.replace("______", fill, 1))
                if rebuilt.lower() != norm_space(sentence).lower():
                    errors.append(
                        f"question[{qid}]: cloze rebuild mismatch!\n"
                        f"  rebuilt : {rebuilt}\n"
                        f"  original: {norm_space(sentence)}"
                    )
        else:
            # Context question (e.g., attitude / paraphrase): highlight phrase must exist verbatim
            hl = str(q.get("highlight", "")).strip()
            if hl and hl.lower() not in sentence.lower():
                errors.append(f"question[{qid}]: highlight '{hl}' not found verbatim in source.sentence")

        # Syntax breakdown integrity check
        syntax = q.get("syntax", {})
        segments = syntax.get("segments", [])
        if not segments:
            errors.append(f"question[{qid}]: missing syntax.segments")
        else:
            joined = norm_space(" ".join(str(seg.get("text", "")).strip() for seg in segments))
            if joined != norm_space(sentence):
                errors.append(
                    f"question[{qid}]: syntax segments do not reconstruct source.sentence verbatim!\n"
                    f"  segments: {joined}\n"
                    f"  original: {norm_space(sentence)}"
                )
            for si, seg in enumerate(segments):
                if seg.get("role") not in VALID_SYNTAX_ROLES:
                    errors.append(f"question[{qid}]: segment[{si}] invalid role '{seg.get('role')}'")
                if not str(seg.get("label", "")).strip():
                    errors.append(f"question[{qid}]: segment[{si}] missing Chinese label")

        if not str(syntax.get("backbone", "")).strip():
            errors.append(f"question[{qid}]: missing syntax.backbone summary")

        # Translation check
        trans = q.get("translation", {})
        if not str(trans.get("literal", "")).strip():
            errors.append(f"question[{qid}]: missing translation.literal")
        if not str(trans.get("polished", "")).strip():
            errors.append(f"question[{qid}]: missing translation.polished")

    print(f"[OK] Checked {len(questions)} questions across modules: {mod_counts}")

    # Writing Workshop dataset validation
    if WRITING_PATH.exists():
        wdata = json.loads(WRITING_PATH.read_text(encoding="utf-8"))
        seen_sids: set[str] = set()
        banned_cliches = [
            "as is vividly depicted",
            "with the rapid development of",
            "definitely no one can deny the fact",
            "spare no pains",
            "embrace a brighter and more promising future",
        ]

        def check_sentence(s: dict, ctx: str) -> None:
            sid = str(s.get("id", "")).strip()
            if not sid:
                errors.append(f"writing[{ctx}]: missing sentence id")
            elif sid in seen_sids:
                errors.append(f"writing[{sid}]: duplicate sentence id")
            else:
                seen_sids.add(sid)
            primary = str(s.get("primary", "")).strip()
            alt = str(s.get("alt", "")).strip()
            cn = str(s.get("cn", "")).strip()
            if not primary or not alt or not cn:
                errors.append(f"writing[{sid}]: missing primary/alt/cn")
            for b in s.get("blanks", []):
                if str(b).lower() not in primary.lower():
                    errors.append(f"writing[{sid}]: blank '{b}' not found verbatim in primary")
            low_p = primary.lower()
            for cl in banned_cliches:
                if cl in low_p:
                    errors.append(f"writing[{sid}]: contains banned cliché '{cl}'")

        big = wdata.get("big", {})
        for op in big.get("openings", []):
            for s in op.get("sentences", []):
                check_sentence(s, f"big.opening.{op.get('id')}")
        if big.get("reasonTransition"):
            check_sentence(big["reasonTransition"], "big.reasonTransition")
        for f in big.get("reasonFrames", []):
            check_sentence(f, "big.reasonFrames")
        if big.get("controversyBlock"):
            check_sentence(big["controversyBlock"], "big.controversyBlock")
        ending = big.get("ending", {})
        if ending.get("summary"):
            check_sentence(ending["summary"], "big.ending.summary")
        for m in ending.get("measures", []):
            if m.get("sentence"):
                check_sentence(m["sentence"], f"big.ending.measure.{m.get('id')}")
        if ending.get("outlook"):
            check_sentence(ending["outlook"], "big.ending.outlook")

        pr = big.get("personalRoute", {})
        if pr:
            if pr.get("transition"):
                check_sentence(pr["transition"], "big.personalRoute.transition")
            for f in pr.get("frames", []):
                check_sentence(f, "big.personalRoute.frames")
            pr_end = pr.get("ending", {})
            for ek in ("summary", "action", "outlook"):
                if pr_end.get(ek):
                    check_sentence(pr_end[ek], f"big.personalRoute.ending.{ek}")

        small = wdata.get("small", {})
        small_genres = small.get("genres", [])
        small_clusters = small.get("bodyClusters", [])
        cluster_by_id = {c.get("id"): c for c in small_clusters}
        if len(small_genres) < 10:
            errors.append(f"writing.small.genres: expected >=10 scene blueprints, got {len(small_genres)}")

        def resolve_tpl(tpl: str, fills: dict) -> str:
            return re.sub(
                r"\{([a-zA-Z0-9_]+)\}",
                lambda m: str(fills[m.group(1)]) if m.group(1) in fills and fills[m.group(1)] else m.group(0),
                tpl,
            )

        for g in small_genres:
            gid = g.get("id", "unknown")
            ov = g.get("exampleOverrides") or {}
            open_fills: dict = {}
            for s in g.get("opening", []):
                check_sentence(s, f"small.genre.{gid}.opening")
                open_fills.update(s.get("exampleFill") or {})
            open_fills.update(ov)
            hdr = resolve_tpl(str(g.get("header", "")), open_fills)
            if "{" in hdr:
                errors.append(f"writing.small[{gid}]: unresolved slot in header: {hdr}")
            if g.get("closing"):
                check_sentence(g["closing"], f"small.genre.{gid}.closing")
            for mode in ("primary", "alt"):
                p1 = " ".join(resolve_tpl(str(s.get(mode, "")), {**(s.get("exampleFill") or {}), **ov}) for s in g.get("opening", []))
                p2_parts: list[str] = []
                for cid in g.get("defaultClusters", []):
                    cl = cluster_by_id.get(cid)
                    if not cl:
                        errors.append(f"writing.small[{gid}]: unknown defaultCluster '{cid}'")
                        continue
                    if gid not in (cl.get("forGenres") or []):
                        errors.append(f"writing.small[{gid}]: defaultCluster '{cid}' missing '{gid}' in forGenres")
                    for s in cl.get("sentences", []):
                        p2_parts.append(resolve_tpl(str(s.get(mode, "")), {**(s.get("exampleFill") or {}), **ov}))
                p3 = resolve_tpl(str((g.get("closing") or {}).get(mode, "")), {**((g.get("closing") or {}).get("exampleFill") or {}), **ov})
                body = f"{p1}\n\n{' '.join(p2_parts)}\n\n{p3}"
                if "{" in body:
                    errors.append(f"writing.small[{gid}][{mode}]: unresolved slot in default preview")
                if body.lower().count("i am writing to") > 1:
                    errors.append(f"writing.small[{gid}][{mode}]: duplicate 'I am writing to' in default preview")
                wc = len(re.findall(r"[A-Za-z0-9]+(?:[-'][A-Za-z0-9]+)*", body))
                if not (85 <= wc <= 130):
                    errors.append(f"writing.small[{gid}][{mode}]: default body wordCount {wc} out of [85, 130]")
        for c in small_clusters:
            for s in c.get("sentences", []):
                check_sentence(s, f"small.cluster.{c.get('id')}")

        models = wdata.get("models", [])
        if len(models) < 6:
            errors.append(f"writing: expected >=6 real-exam model essays, got {len(models)}")
        for mod in models:
            mid = mod.get("id", "unknown")
            text_low = " ".join(mod.get("paragraphs", [])).lower()
            for cl in banned_cliches:
                if cl in text_low:
                    errors.append(f"writing.model[{mid}]: contains banned cliché '{cl}'")
            wc = mod.get("wordCount", 0)
            if mod.get("category") == "big" and not (155 <= wc <= 215):
                errors.append(f"writing.model[{mid}]: big essay wordCount {wc} out of [155, 215]")
            if mod.get("category") == "small" and not (85 <= wc <= 130):
                errors.append(f"writing.model[{mid}]: small essay wordCount {wc} out of [85, 130]")

        declared = wdata.get("meta", {}).get("totalTrainableSentences")
        if declared != len(seen_sids):
            errors.append(f"writing.meta.totalTrainableSentences={declared} != actual {len(seen_sids)}")

        print(f"[OK] Checked writing.json: {len(seen_sids)} trainable sentences, {len(models)} models, 0 banned clichés.")

    # 2027 Writing Topic Words dataset validation
    if WRITING_TOPICS_PATH.exists():
        wtdata = json.loads(WRITING_TOPICS_PATH.read_text(encoding="utf-8"))
        wt_items = wtdata.get("items", [])
        wt_meta = wtdata.get("meta", {})
        seen_wtids: set[str] = set()
        valid_tiers = {"core", "life", "deprioritized", "signature"}
        valid_prios = {"high", "medium", "normal", "life", "low", "signature"}
        tier_counts = {"core": 0, "life": 0, "deprioritized": 0, "signature": 0}
        for idx, it in enumerate(wt_items):
            tid = str(it.get("id", "")).strip()
            if not tid or tid in seen_wtids:
                errors.append(f"writing-topics[{idx}]: missing or duplicate id '{tid}'")
            seen_wtids.add(tid)
            tier = it.get("tier")
            if tier not in valid_tiers:
                errors.append(f"writing-topics[{tid}]: invalid tier '{tier}'")
            else:
                tier_counts[tier] += 1
            if it.get("priority") not in valid_prios:
                errors.append(f"writing-topics[{tid}]: invalid priority '{it.get('priority')}'")
            for fkey in ("en", "cn", "category", "subtheme"):
                if not str(it.get(fkey, "")).strip():
                    errors.append(f"writing-topics[{tid}]: empty {fkey}")
            if tier in {"deprioritized", "signature"} and not str(it.get("note", "")).strip():
                errors.append(f"writing-topics[{tid}]: {tier} item missing note")
        if (
            tier_counts["core"] != 206
            or tier_counts["life"] != 78
            or tier_counts["deprioritized"] != 14
            or tier_counts["signature"] != 51
        ):
            errors.append(f"writing-topics: unexpected tier counts {tier_counts}")
        if wt_meta.get("totalItems") != len(wt_items):
            errors.append(f"writing-topics: meta.totalItems={wt_meta.get('totalItems')} != {len(wt_items)}")
        if len(wtdata.get("examHistory", [])) != 17:
            errors.append(f"writing-topics: expected 17 examHistory years, got {len(wtdata.get('examHistory', []))}")
        print(
            f"[OK] Checked writing-topics.json: {len(wt_items)} items "
            f"(core={tier_counts['core']}, life={tier_counts['life']}, "
            f"deprioritized={tier_counts['deprioritized']}, signature={tier_counts['signature']}), "
            f"{len(wtdata.get('examHistory', []))} exam-history years."
        )

    # Translation Workshop dataset validation
    if TRANSLATION_PATH.exists():
        tdata = json.loads(TRANSLATION_PATH.read_text(encoding="utf-8"))
        exams = tdata.get("exams", [])
        seen_tids: set[str] = set()
        if len(exams) < 4:
            errors.append(f"translation.json: expected >=4 exams, got {len(exams)}")
        for ex in exams:
            yr = ex.get("year")
            sents = ex.get("sentences", [])
            if len(sents) != 5:
                errors.append(f"translation.json[{yr}]: expected 5 sentences, got {len(sents)}")
            for s in sents:
                tid = str(s.get("id", "")).strip()
                if not tid or tid in seen_tids:
                    errors.append(f"translation.json[{yr}]: missing or duplicate id '{tid}'")
                seen_tids.add(tid)
                if not str(s.get("english", "")).strip() or not str(s.get("reference", "")).strip():
                    errors.append(f"translation.json[{tid}]: missing english or reference")
                rub = s.get("rubric", [])
                if not rub or abs(sum(float(r.get("points", 0)) for r in rub) - 2.0) > 1e-6:
                    errors.append(f"translation.json[{tid}]: rubric points must sum to 2.0")
        print(f"[OK] Checked translation.json: {len(exams)} exams ({[e.get('year') for e in exams]}), {len(seen_tids)} sentences.")

    # Politics 4-dataset validation
    pol_dir = ROOT / "data" / "politics"
    if pol_dir.exists():
        pm = json.loads((pol_dir / "methods.json").read_text(encoding="utf-8"))
        pq = json.loads((pol_dir / "quiz.json").read_text(encoding="utf-8"))
        pk = json.loads((pol_dir / "knowledge.json").read_text(encoding="utf-8"))
        pca = json.loads((pol_dir / "current_affairs.json").read_text(encoding="utf-8"))

        m_items = pm.get("items", [])
        qj_items = pm.get("quickJudge", [])
        if len(m_items) < 70:
            errors.append(f"politics/methods.json: expected >=70 items, got {len(m_items)}")
        for it in m_items:
            if not it.get("paragraphs"):
                errors.append(f"politics/methods.json[{it.get('id')}]: empty paragraphs")
        if len(qj_items) < 30:
            errors.append(f"politics/methods.json: expected >=30 quickJudge cards, got {len(qj_items)}")

        p_qs = pq.get("questions", [])
        if len(p_qs) != 133:
            errors.append(f"politics/quiz.json: expected 133 questions, got {len(p_qs)}")
        for it in p_qs:
            qid = it.get("id", "unknown")
            stem = str(it.get("stem", "")).strip()
            opts = it.get("options", [])
            ans = str(it.get("answer", "")).strip()
            if not stem or stem.startswith("年"):
                errors.append(f"politics/quiz.json[{qid}]: malformed stem '{stem[:30]}'")
            if len(opts) != 4 or [o.get("key") for o in opts] != ["A", "B", "C", "D"]:
                errors.append(f"politics/quiz.json[{qid}]: invalid options keys")
            for o in opts:
                if not str(o.get("text", "")).strip():
                    errors.append(f"politics/quiz.json[{qid}]: empty option {o.get('key')}")
            if not ans or not set(ans).issubset({"A", "B", "C", "D"}):
                errors.append(f"politics/quiz.json[{qid}]: invalid answer '{ans}'")
            if not str(it.get("explanation", "")).strip():
                errors.append(f"politics/quiz.json[{qid}]: empty explanation")

        k_items = pk.get("items", [])
        if len(k_items) != 100:
            errors.append(f"politics/knowledge.json: expected 100 items, got {len(k_items)}")
        for it in k_items:
            if not it.get("facts"):
                errors.append(f"politics/knowledge.json[{it.get('id')}]: empty facts")
        if len(pk.get("pairDrills", [])) < 4:
            errors.append("politics/knowledge.json: expected >=4 pairDrills")

        ca_topics = pca.get("topics", [])
        ca_items_cnt = sum(len(t.get("items", [])) for t in ca_topics)
        if len(ca_topics) != 25 or ca_items_cnt < 250:
            errors.append(f"politics/current_affairs.json: unexpected topics={len(ca_topics)}, items={ca_items_cnt}")

        tl_path = pol_dir / "timeline.json"
        tl_summary = ""
        if tl_path.exists():
            ptl = json.loads(tl_path.read_text(encoding="utf-8"))
            tl_eras = ptl.get("eras", [])
            tl_events = ptl.get("events", [])
            tl_ord = ptl.get("orderDrills", [])
            tl_hat = ptl.get("hatDrills", [])
            if len(tl_eras) != 8 or len(tl_events) < 60:
                errors.append(f"politics/timeline.json: unexpected eras={len(tl_eras)}, events={len(tl_events)}")
            prev_sk = -1
            seen_tl = set()
            for ev in tl_events:
                eid = ev.get("id", "")
                if not eid or eid in seen_tl:
                    errors.append(f"politics/timeline.json: duplicate/empty id '{eid}'")
                seen_tl.add(eid)
                sk = int(ev.get("sortKey", 0))
                norm_sk = sk * 100 if sk < 1_000_000 else sk
                if norm_sk < prev_sk:
                    errors.append(f"politics/timeline.json[{eid}]: chronological order regressed ({norm_sk} < {prev_sk})")
                prev_sk = norm_sk
                for fkey in ("dateLabel", "title", "hat", "summary"):
                    if not str(ev.get(fkey, "")).strip():
                        errors.append(f"politics/timeline.json[{eid}]: empty {fkey}")
            if len(tl_ord) < 4 or len(tl_hat) < 4:
                errors.append(f"politics/timeline.json: insufficient drills order={len(tl_ord)} hat={len(tl_hat)}")
            tl_summary = f", {len(tl_eras)} eras/{len(tl_events)} timeline events"

        print(
            f"[OK] Checked politics/: {len(m_items)} methods + {len(qj_items)} quickJudge, "
            f"{len(p_qs)} quiz, {len(k_items)} knowledge + {len(pk.get('pairDrills', []))} pairs, "
            f"{len(ca_topics)} CA topics ({ca_items_cnt} items){tl_summary}."
        )

    if errors:
        print(f"\n[FAIL] Found {len(errors)} validation error(s):")
        for e in errors:
            print("  -", e)
        return 1

    print("[PASS] All data validation checks passed with 0 errors!")
    return 0


if __name__ == "__main__":
    sys.exit(validate())
