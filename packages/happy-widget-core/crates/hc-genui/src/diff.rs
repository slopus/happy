//! A `diff` component's unified diff, computed from the text before and after a change
//! (`docs/genui/components/diff.md`).

#[derive(Clone, Copy, PartialEq, Eq)]
enum Op {
    Same,
    Removed,
    Added,
}

/// A text's lines, a final newline ending the last rather than starting another.
fn lines(text: &str) -> Vec<&str> {
    if text.is_empty() {
        return Vec::new();
    }
    text.strip_suffix('\n')
        .unwrap_or(text)
        .split('\n')
        .collect()
}

/// Every line of `before` and `after` in order, each kept, removed or added, by a longest
/// common subsequence of lines after the shared start and end are set aside.
fn script<'a>(before: &[&'a str], after: &[&'a str]) -> Vec<(Op, &'a str)> {
    let head = before.iter().zip(after).take_while(|(a, b)| a == b).count();
    let tail = before[head..]
        .iter()
        .rev()
        .zip(after[head..].iter().rev())
        .take_while(|(a, b)| a == b)
        .count();
    let old = &before[head..before.len() - tail];
    let new = &after[head..after.len() - tail];
    // `common[i][j]`: the longest common subsequence of `old[i..]` and `new[j..]`.
    let width = new.len() + 1;
    let mut common = vec![0u16; (old.len() + 1) * width];
    for i in (0..old.len()).rev() {
        for j in (0..new.len()).rev() {
            common[i * width + j] = if old[i] == new[j] {
                common[(i + 1) * width + j + 1] + 1
            } else {
                common[(i + 1) * width + j].max(common[i * width + j + 1])
            };
        }
    }
    let mut out: Vec<(Op, &str)> = before[..head].iter().map(|l| (Op::Same, *l)).collect();
    let (mut i, mut j) = (0, 0);
    while i < old.len() || j < new.len() {
        if i < old.len() && j < new.len() && old[i] == new[j] {
            out.push((Op::Same, old[i]));
            i += 1;
            j += 1;
        } else if j < new.len()
            && (i == old.len() || common[i * width + j + 1] >= common[(i + 1) * width + j])
        {
            out.push((Op::Added, new[j]));
            j += 1;
        } else {
            out.push((Op::Removed, old[i]));
            i += 1;
        }
    }
    out.extend(before[before.len() - tail..].iter().map(|l| (Op::Same, *l)));
    // Removals before additions within a run of changes, as unified diffs write them.
    let mut at = 0;
    while at < out.len() {
        if out[at].0 == Op::Same {
            at += 1;
            continue;
        }
        let end = out[at..]
            .iter()
            .position(|(op, _)| *op == Op::Same)
            .map_or(out.len(), |n| at + n);
        out[at..end].sort_by_key(|(op, _)| *op == Op::Added);
        at = end;
    }
    out
}

/// A hunk header's range: `start,count`, the count left out when it is 1, and the line before
/// the hunk as the start when it holds none of that side's lines.
fn range(first: usize, count: usize) -> String {
    match count {
        0 => format!("{},0", first.saturating_sub(1)),
        1 => format!("{first}"),
        n => format!("{first},{n}"),
    }
}

/// The unified diff of `before` and `after`: `@@` hunks of the changed lines with `context`
/// unchanged lines around each, joined where they would overlap. `None` when nothing changed.
/// Each text holds at most [`crate::validate::MAX_DIFF_LINES`] lines.
pub fn unified(before: &str, after: &str, context: usize) -> Option<String> {
    let (old, new) = (lines(before), lines(after));
    let ops = script(&old, &new);
    let changed: Vec<usize> = ops
        .iter()
        .enumerate()
        .filter(|(_, (op, _))| *op != Op::Same)
        .map(|(i, _)| i)
        .collect();
    let first = *changed.first()?;
    // Hunks as ranges of `ops`, each change widened by `context` and overlapping ones merged.
    let mut hunks: Vec<(usize, usize)> = Vec::new();
    let mut current = (first.saturating_sub(context), first + 1 + context);
    for &i in &changed[1..] {
        let (start, end) = (i.saturating_sub(context), i + 1 + context);
        if start <= current.1 {
            current.1 = end;
        } else {
            hunks.push(current);
            current = (start, end);
        }
    }
    hunks.push(current);
    // Line numbers on each side, 1-based, at every position of `ops`.
    let mut old_at = Vec::with_capacity(ops.len() + 1);
    let mut new_at = Vec::with_capacity(ops.len() + 1);
    let (mut o, mut n) = (1, 1);
    for (op, _) in &ops {
        old_at.push(o);
        new_at.push(n);
        if *op != Op::Added {
            o += 1;
        }
        if *op != Op::Removed {
            n += 1;
        }
    }
    let mut text = Vec::new();
    for (start, end) in hunks {
        let end = end.min(ops.len());
        let part = &ops[start..end];
        let old_count = part.iter().filter(|(op, _)| *op != Op::Added).count();
        let new_count = part.iter().filter(|(op, _)| *op != Op::Removed).count();
        text.push(format!(
            "@@ -{} +{} @@",
            range(old_at[start], old_count),
            range(new_at[start], new_count)
        ));
        for (op, line) in part {
            let mark = match op {
                Op::Same => ' ',
                Op::Removed => '-',
                Op::Added => '+',
            };
            text.push(format!("{mark}{line}"));
        }
    }
    Some(text.join("\n"))
}

#[cfg(test)]
mod tests {
    use super::unified;

    #[test]
    fn writes_one_hunk_with_context_around_a_change() {
        let before = "a\nb\nc\nd\ne\nf\ng\nh\n";
        let after = "a\nb\nc\nD\ne\nf\ng\nh\n";
        assert_eq!(
            unified(before, after, 3).unwrap(),
            "@@ -1,7 +1,7 @@\n a\n b\n c\n-d\n+D\n e\n f\n g"
        );
        assert_eq!(unified(before, after, 0).unwrap(), "@@ -4 +4 @@\n-d\n+D");
    }

    #[test]
    fn splits_far_changes_into_hunks_and_joins_near_ones() {
        let text = |words: &[(usize, &str)]| -> String {
            (1..=20)
                .map(|i| match words.iter().find(|(n, _)| *n == i) {
                    Some((_, word)) => format!("{word}\n"),
                    None => format!("{i}\n"),
                })
                .collect()
        };
        let before = text(&[]);
        let after = text(&[(2, "two"), (18, "eighteen")]);
        let diff = unified(&before, &after, 1).unwrap();
        assert_eq!(
            diff,
            "@@ -1,3 +1,3 @@\n 1\n-2\n+two\n 3\n@@ -17,3 +17,3 @@\n 17\n-18\n+eighteen\n 19"
        );
        let both = text(&[(2, "two"), (4, "four")]);
        assert_eq!(
            unified(&before, &both, 1).unwrap(),
            "@@ -1,5 +1,5 @@\n 1\n-2\n+two\n 3\n-4\n+four\n 5"
        );
    }

    #[test]
    fn counts_pure_additions_and_removals_from_the_line_before() {
        assert_eq!(
            unified("a\nb\n", "a\nx\nb\n", 0).unwrap(),
            "@@ -1,0 +2 @@\n+x"
        );
        assert_eq!(unified("a\nb\n", "b\n", 0).unwrap(), "@@ -1 +0,0 @@\n-a");
        assert_eq!(unified("", "new\n", 3).unwrap(), "@@ -0,0 +1 @@\n+new");
    }

    #[test]
    fn is_none_for_identical_texts() {
        assert_eq!(unified("same\n", "same\n", 3), None);
        assert_eq!(unified("", "", 3), None);
    }
}
