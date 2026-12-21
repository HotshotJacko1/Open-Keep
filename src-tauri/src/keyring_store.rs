// Copyright (c) 2026. Licensed under AGPLv3.
//
// Every read and write of the system keyring (Credential Manager on Windows,
// Secret Service on Linux) goes through here, because on Linux a call can wait
// for the user: a locked keyring shows an "unlock your keyring" prompt, and the
// library waits up to a year for its answer. GNOME sometimes never shows that
// prompt (after automatic login), and the app then sat on "Loading..." for ever.
//
// So a call gets LIMIT to finish. After that the caller carries on as if there
// were no keyring (docs/plans/D2-linux-desktop.md, decision 2) and later calls
// fail at once, until the prompt is answered. The last write refused in the
// meantime is then made, so the keyring never keeps an older value than the app.

use std::collections::HashMap;
use std::fmt;
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, LazyLock, Mutex, MutexGuard};
use std::time::Duration;

use zeroize::Zeroizing;

const SERVICE: &str = "com.jackbarkerapps.openkeep";

/// Long enough to type a password into the prompt, short enough to sit through
/// when there's no prompt to see.
const LIMIT: Duration = Duration::from_secs(15);

#[derive(Debug, Clone, PartialEq)]
pub enum Error {
    /// The keyring works and has nothing under this name.
    NoEntry,
    /// It's still waiting, most likely for an unlock prompt.
    NotAnswering,
    Failed(String),
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::NoEntry => write!(f, "nothing stored"),
            Error::NotAnswering => write!(f, "the system keyring isn't answering (it may be locked)"),
            Error::Failed(e) => write!(f, "{e}"),
        }
    }
}

pub fn get(user: &'static str) -> Result<Zeroizing<String>, Error> {
    KEYRING.get(user)
}

pub fn set(user: &'static str, value: &str) -> Result<(), Error> {
    KEYRING.write(user, Some(Zeroizing::new(value.to_owned())))
}

/// Deleting something that isn't there is fine.
pub fn delete(user: &'static str) -> Result<(), Error> {
    KEYRING.write(user, None)
}

static KEYRING: LazyLock<Keyring<System>> = LazyLock::new(|| Keyring::new(System, LIMIT));

trait Backend: Send + Sync + 'static {
    fn get(&self, user: &str) -> Result<Zeroizing<String>, Error>;
    fn set(&self, user: &str, value: &str) -> Result<(), Error>;
    fn delete(&self, user: &str) -> Result<(), Error>;
}

struct System;

impl System {
    fn entry(user: &str) -> Result<keyring::Entry, Error> {
        keyring::Entry::new(SERVICE, user).map_err(Error::from)
    }
}

impl From<keyring::Error> for Error {
    fn from(error: keyring::Error) -> Self {
        match error {
            keyring::Error::NoEntry => Error::NoEntry,
            other => Error::Failed(other.to_string()),
        }
    }
}

impl Backend for System {
    fn get(&self, user: &str) -> Result<Zeroizing<String>, Error> {
        Ok(Zeroizing::new(Self::entry(user)?.get_password()?))
    }
    fn set(&self, user: &str, value: &str) -> Result<(), Error> {
        Ok(Self::entry(user)?.set_password(value)?)
    }
    fn delete(&self, user: &str) -> Result<(), Error> {
        Ok(Self::entry(user)?.delete_credential()?)
    }
}

/// A value to store, or None to delete.
type Write = Option<Zeroizing<String>>;

#[derive(Default)]
struct State {
    /// A call ran out of time and its thread is still waiting.
    stuck: bool,
    /// The latest write per name refused while stuck.
    refused: HashMap<&'static str, Write>,
}

struct Keyring<B: Backend> {
    backend: Arc<B>,
    limit: Duration,
    /// Held for a whole call, so at most one can be waiting.
    turn: Mutex<()>,
    state: Arc<Mutex<State>>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn write_to(backend: &impl Backend, user: &str, value: &Write) -> Result<(), Error> {
    match value {
        Some(value) => backend.set(user, value),
        None => match backend.delete(user) {
            Err(Error::NoEntry) => Ok(()),
            other => other,
        },
    }
}

impl<B: Backend> Keyring<B> {
    fn new(backend: B, limit: Duration) -> Self {
        Self { backend: Arc::new(backend), limit, turn: Mutex::new(()), state: Arc::default() }
    }

    fn get(&self, user: &'static str) -> Result<Zeroizing<String>, Error> {
        let _turn = lock(&self.turn);
        if lock(&self.state).stuck {
            return Err(Error::NotAnswering);
        }
        self.run(move |backend| backend.get(user))
    }

    fn write(&self, user: &'static str, value: Write) -> Result<(), Error> {
        let _turn = lock(&self.turn);
        {
            let mut state = lock(&self.state);
            if state.stuck {
                state.refused.insert(user, value);
                return Err(Error::NotAnswering);
            }
        }
        self.run(move |backend| write_to(backend, user, &value))
    }

    fn run<T: Send + 'static>(&self, call: impl FnOnce(&B) -> Result<T, Error> + Send + 'static) -> Result<T, Error> {
        // Credential Manager never waits for the user, so Windows needs no thread.
        if cfg!(windows) && !cfg!(test) {
            return call(&self.backend);
        }
        let (tx, rx) = mpsc::channel();
        let (backend, state) = (self.backend.clone(), self.state.clone());
        std::thread::spawn(move || {
            let result = call(&backend);
            {
                // Sent under the lock, so the caller either gets the answer or
                // marks the call as stuck, never both.
                let state = lock(&state);
                if !state.stuck {
                    let _ = tx.send(result);
                    return;
                }
            }
            let answered = matches!(result, Ok(_) | Err(Error::NoEntry));
            finish_late(&*backend, &state, answered);
        });
        match rx.recv_timeout(self.limit) {
            Ok(result) => result,
            Err(RecvTimeoutError::Disconnected) => Err(Error::Failed("the keyring call crashed".into())),
            Err(RecvTimeoutError::Timeout) => {
                let mut state = lock(&self.state);
                if let Ok(result) = rx.try_recv() {
                    return result;
                }
                state.stuck = true;
                log::warn!("The system keyring didn't answer in {:?} (is it locked?); carrying on without it", self.limit);
                Err(Error::NotAnswering)
            }
        }
    }
}

/// The prompt was answered after its caller gave up. If that unlocked the
/// keyring, make the writes refused since; if it was cancelled, forget them
/// rather than prompt again.
fn finish_late<B: Backend>(backend: &B, state: &Mutex<State>, answered: bool) {
    log::info!("The system keyring answered late (usable: {answered})");
    loop {
        let refused = {
            let mut state = lock(state);
            let refused = std::mem::take(&mut state.refused);
            if !answered || refused.is_empty() {
                state.stuck = false;
                return;
            }
            refused
        };
        for (user, value) in refused {
            if let Err(e) = write_to(backend, user, &value) {
                log::warn!("Could not update the system keyring: {e}");
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Condvar;
    use std::time::Instant;

    /// A keyring that, while locked, waits for `answer` like the real one.
    #[derive(Default)]
    struct Fake {
        /// None: waiting at the prompt. Some(true): unlocked. Some(false): cancelled.
        prompt: Mutex<Option<bool>>,
        answered: Condvar,
        values: Mutex<HashMap<String, String>>,
    }

    impl Fake {
        fn unlock(&self) -> Result<(), Error> {
            let prompt = self.answered.wait_while(lock(&self.prompt), |p| p.is_none()).unwrap();
            if *prompt == Some(true) { Ok(()) } else { Err(Error::Failed("cancelled".into())) }
        }
        fn answer(&self, ok: bool) {
            *lock(&self.prompt) = Some(ok);
            self.answered.notify_all();
        }
    }

    impl Backend for Fake {
        fn get(&self, user: &str) -> Result<Zeroizing<String>, Error> {
            self.unlock()?;
            lock(&self.values).get(user).cloned().map(Zeroizing::new).ok_or(Error::NoEntry)
        }
        fn set(&self, user: &str, value: &str) -> Result<(), Error> {
            self.unlock()?;
            lock(&self.values).insert(user.into(), value.into());
            Ok(())
        }
        fn delete(&self, user: &str) -> Result<(), Error> {
            self.unlock()?;
            lock(&self.values).remove(user).map(|_| ()).ok_or(Error::NoEntry)
        }
    }

    /// For calls that should finish: a busy machine can take a while to start a thread.
    const PLENTY: Duration = Duration::from_secs(60);

    /// Gives up quickly, for the prompts these tests leave unanswered.
    fn keyring() -> Keyring<Fake> {
        Keyring::new(Fake::default(), Duration::from_millis(100))
    }

    fn value(text: &str) -> Write {
        Some(Zeroizing::new(text.into()))
    }

    fn wait_until_free(keyring: &Keyring<Fake>) {
        let start = Instant::now();
        while lock(&keyring.state).stuck {
            assert!(start.elapsed() < PLENTY, "still stuck");
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    fn stored(keyring: &Keyring<Fake>, user: &str) -> Option<String> {
        lock(&keyring.backend.values).get(user).cloned()
    }

    #[test]
    fn works_when_unlocked() {
        let mut k = keyring();
        k.limit = PLENTY;
        k.backend.answer(true);
        assert_eq!(k.get("a"), Err(Error::NoEntry));
        k.write("a", value("1")).unwrap();
        assert_eq!(k.get("a").unwrap().as_str(), "1");
        k.write("a", None).unwrap();
        k.write("a", None).unwrap(); // deleting twice is fine
        assert_eq!(k.get("a"), Err(Error::NoEntry));
    }

    #[test]
    fn a_prompt_nobody_answers_does_not_hang_the_app() {
        let mut k = keyring();
        assert_eq!(k.write("a", value("1")), Err(Error::NotAnswering));
        // Later calls don't wait again.
        k.limit = PLENTY;
        let second = Instant::now();
        assert_eq!(k.get("a"), Err(Error::NotAnswering));
        assert!(second.elapsed() < PLENTY / 2);
        k.backend.answer(false);
    }

    #[test]
    fn a_late_unlock_saves_the_value_and_frees_the_keyring() {
        let mut k = keyring();
        assert_eq!(k.write("a", value("1")), Err(Error::NotAnswering));
        k.backend.answer(true);
        wait_until_free(&k);
        k.limit = PLENTY;
        assert_eq!(k.get("a").unwrap().as_str(), "1");
    }

    #[test]
    fn a_late_unlock_ends_with_the_latest_write() {
        // The key changed, and another was forgotten, while the prompt was open:
        // the older key must not come back.
        let k = keyring();
        lock(&k.backend.values).insert("b".into(), "old".into());
        assert_eq!(k.write("a", value("old")), Err(Error::NotAnswering));
        assert_eq!(k.write("a", value("newer")), Err(Error::NotAnswering));
        assert_eq!(k.write("a", value("newest")), Err(Error::NotAnswering));
        assert_eq!(k.write("b", None), Err(Error::NotAnswering));
        k.backend.answer(true);
        wait_until_free(&k);
        assert_eq!(stored(&k, "a").as_deref(), Some("newest"));
        assert_eq!(stored(&k, "b"), None);
    }

    #[test]
    fn a_cancelled_prompt_drops_the_refused_writes() {
        let k = keyring();
        assert_eq!(k.get("a"), Err(Error::NotAnswering));
        assert_eq!(k.write("a", value("1")), Err(Error::NotAnswering));
        k.backend.answer(false);
        wait_until_free(&k);
        assert_eq!(stored(&k, "a"), None);
        assert!(lock(&k.state).refused.is_empty());
    }
}
