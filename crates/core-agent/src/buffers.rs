use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

/// Overlay of unsaved editor buffers so Agent reads match the IDE.
#[derive(Default)]
pub struct BufferStore {
    files: Mutex<HashMap<String, String>>,
}

fn global() -> &'static BufferStore {
    static STORE: OnceLock<BufferStore> = OnceLock::new();
    STORE.get_or_init(BufferStore::default)
}

impl BufferStore {
    pub fn replace_all(&self, files: HashMap<String, String>) {
        if let Ok(mut guard) = self.files.lock() {
            *guard = files;
        }
    }

    pub fn get(&self, rel: &str) -> Option<String> {
        self.files.lock().ok().and_then(|g| g.get(rel).cloned())
    }
}

pub fn replace_buffers(files: HashMap<String, String>) {
    global().replace_all(files);
}

pub fn read_buffer(rel: &str) -> Option<String> {
    global().get(rel)
}
