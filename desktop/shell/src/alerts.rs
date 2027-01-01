//! What deserves an alert of Windows: only what is new since the last look.
use std::{
    collections::{HashMap, HashSet},
    time::{Duration, Instant},
};

use serde::Deserialize;

use crate::words::say;

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    kind: String,
    project_name: Option<String>,
    task_id: Option<String>,
    task_number: Option<u32>,
    execution_id: Option<String>,
    title: String,
    reason: String,
    since: String,
    path: String,
}
#[derive(Clone, Debug, PartialEq)]
pub struct Alert {
    pub title: String,
    pub body: String,
    pub path: String,
}

/// Something that goes away for a moment and comes back is not news.
const AGAIN: Duration = Duration::from_secs(120);
const MOST: usize = 3;

impl Item {
    fn alert_title(&self) -> Option<String> {
        let task = format!("T-{}", self.task_number.unwrap_or_default());
        let title = &self.title;
        Some(match self.kind.as_str() {
            "command" => say!("{task} : l’agent attend ton accord", "{task}: the agent is waiting for your approval"),
            "review" => say!("{task} est prête à relire", "{task} is ready to review"),
            "blocked" => say!("{task} est bloquée", "{task} is blocked"),
            "silent" => say!("{task} : aucun signe de l’agent", "{task}: no sign from the agent"),
            "held" => say!("{title} est en pause", "{title} is paused"),
            "question" => title.clone(),
            "approval" => say!("À approuver : {title}", "To approve: {title}"),
            _ => return None,
        })
    }
    /// The same thing keeps its key, even when its task changes a little. Each command is a new question.
    fn key(&self) -> Key {
        let once = match self.kind.as_str() {
            "command" => format!("{} {}", self.execution_id.as_deref().unwrap_or_default(), self.since),
            "question" | "approval" => format!("{} {}", self.path, self.since),
            _ => String::new(),
        };
        (self.kind.clone(), self.task_id.clone().unwrap_or_else(|| self.title.clone()), once)
    }
}
type Key = (String, String, String);

fn short(text: String) -> String {
    text.chars().take(250).collect()
}

#[derive(Default)]
pub struct Alerts {
    seen: Option<HashSet<Key>>,
    told: HashMap<Key, Instant>,
}
impl Alerts {
    /// Call with everything that waits for the owner, and the tasks at work. The first look tells nothing.
    pub fn look(&mut self, attention: &[Item], working: &[String], now: Instant) -> Vec<Alert> {
        // An agent took the task again: what comes out of it is news, however fast.
        self.told.retain(|key, at| !working.contains(&key.1) && now.duration_since(*at) <= AGAIN);
        let items: Vec<(Key, String, &Item)> = attention.iter().filter_map(|a| Some((a.key(), a.alert_title()?, a))).collect();
        let fresh: Vec<_> = match &self.seen {
            Some(seen) => items.iter().filter(|(key, ..)| !seen.contains(key) && !self.told.contains_key(key)).collect(),
            None => vec![],
        };
        let alerts = if fresh.len() > MOST {
            let all: Vec<&str> = fresh.iter().map(|(_, title, _)| title.as_str()).collect();
            let n = fresh.len();
            vec![Alert { title: say!("{n} choses t’attendent dans Atlas", "{n} things are waiting for you in Atlas"), body: short(all.join("\n")), path: "/".into() }]
        } else {
            fresh
                .iter()
                .map(|(_, title, a)| {
                    let project = a.project_name.clone().unwrap_or_default();
                    let place = if a.task_number.is_some() { format!("{project} · {}", a.title) } else { project };
                    let body = [place, a.reason.clone()].into_iter().filter(|t| !t.is_empty()).collect::<Vec<_>>().join("\n");
                    Alert { title: title.clone(), body: short(body), path: a.path.clone() }
                })
                .collect()
        };
        for (key, ..) in &items {
            self.told.insert(key.clone(), now);
        }
        self.seen = Some(items.into_iter().map(|(key, ..)| key).collect());
        alerts
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(kind: &str, task: &str, number: u32, since: &str) -> Item {
        Item {
            kind: kind.into(),
            project_name: Some("Démo".into()),
            task_id: Some(task.into()),
            task_number: Some(number),
            execution_id: None,
            title: "Accueil".into(),
            reason: "Prête.".into(),
            since: since.into(),
            path: "/x".into(),
        }
    }
    fn after(start: Instant, seconds: u64) -> Instant {
        start + Duration::from_secs(seconds)
    }

    #[test]
    fn only_what_is_new_is_told() {
        let (mut a, t) = (Alerts::default(), Instant::now());
        assert!(a.look(&[item("review", "a", 1, "1")], &[], t).is_empty()); // already there when Atlas opened
        assert!(a.look(&[item("review", "a", 1, "2")], &[], after(t, 1)).is_empty());
        let news = a.look(&[item("review", "a", 1, "2"), item("blocked", "b", 2, "2")], &[], after(t, 2));
        assert_eq!(news, [Alert { title: "T-2 est bloquée".into(), body: "Démo · Accueil\nPrête.".into(), path: "/x".into() }]);
    }
    #[test]
    fn what_flickers_is_told_once() {
        let (mut a, t) = (Alerts::default(), Instant::now());
        a.look(&[], &[], t);
        assert_eq!(a.look(&[item("review", "a", 1, "1")], &[], after(t, 1)).len(), 1);
        a.look(&[], &[], after(t, 2));
        assert!(a.look(&[item("review", "a", 1, "1")], &[], after(t, 5)).is_empty());
        a.look(&[], &[], after(t, 6));
        assert_eq!(a.look(&[item("review", "a", 1, "1")], &[], after(t, 200)).len(), 1);
    }
    #[test]
    fn a_quick_correction_is_told() {
        let (mut a, t) = (Alerts::default(), Instant::now());
        a.look(&[], &[], t);
        assert_eq!(a.look(&[item("review", "a", 1, "1")], &[], after(t, 1)).len(), 1);
        a.look(&[], &["a".into()], after(t, 5)); // sent back, and an agent works on it
        assert_eq!(a.look(&[item("review", "a", 1, "1")], &[], after(t, 40)).len(), 1);
    }
    #[test]
    fn each_command_is_a_new_question_and_quiet_things_stay_quiet() {
        let (mut a, t) = (Alerts::default(), Instant::now());
        a.look(&[], &[], t);
        assert_eq!(a.look(&[item("command", "a", 1, "1")], &["a".into()], after(t, 1)).len(), 1);
        assert_eq!(a.look(&[item("command", "a", 1, "2")], &["a".into()], after(t, 2)).len(), 1);
        assert!(a.look(&[item("command", "a", 1, "2"), item("prerequisite", "c", 3, "1"), item("idle", "d", 4, "1")], &["a".into()], after(t, 3)).is_empty());
    }
    #[test]
    fn many_at_once_become_one_alert() {
        let (mut a, t) = (Alerts::default(), Instant::now());
        a.look(&[], &[], t);
        let many: Vec<Item> = (1..5).map(|n| item("review", &n.to_string(), n, "1")).collect();
        let news = a.look(&many, &[], after(t, 1));
        assert_eq!(news.len(), 1);
        assert_eq!((news[0].title.as_str(), news[0].path.as_str()), ("4 choses t’attendent dans Atlas", "/"));
    }
}
