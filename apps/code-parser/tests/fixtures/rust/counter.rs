use std::collections::{HashMap, hash_map::{Entry, self}};
use std::fmt::{self, Debug as Dbg};
use crate::util::helper;
use crate::util::Config as Cfg;
use super::shared::*;
use serde;

pub const LIMIT: u32 = 10;
static mut TOTAL: u64 = 0;

type History = Vec<u32>;

pub enum Mode {
    Fast,
    Slow(u32),
}

pub trait Runnable: Debug + Send {
    const RETRIES: u8 = 3;
    fn run(&self) -> u32;
    fn twice(&self) -> u32 {
        self.run() + self.run()
    }
}

pub struct Counter {
    value: u32,
    history: Vec<u32>,
    config: crate::util::Config,
}

impl Counter {
    pub fn new(config: crate::util::Config) -> Self {
        Self { value: 0, history: Vec::new(), config }
    }

    pub fn bump(&mut self, step: u32) -> u32 {
        self.value += step;
        self.history.push(self.value);
        helper(self.value);
        let total = &mut self.history;
        total.clear();
        let doubled = |x: u32| x * 2 + step;
        let first = self.history[0];
        let Some(top) = self.history.last() else {
            return Self::new(Cfg::default()).value;
        };
        match self.config.mode {
            Mode::Fast => doubled(first),
            Mode::Slow(n) => n + *top,
            _ => LIMIT,
        }
    }

    fn reset(&mut self) {
        for (index, item) in self.history.iter().enumerate() {
            self.value = index as u32 + item;
        }
        unsafe {
            TOTAL += 1;
        }
        println!("reset {}", self.value);
    }
}

impl Runnable for Counter {
    fn run(&self) -> u32 {
        self.value
    }
}

mod nested {
    pub fn inner(x: &super::Counter) -> u32 {
        let (a, b) = (x.value, super::LIMIT);
        a + b + crate::util::helper2(x)
    }
}

pub fn make() -> Counter {
    Counter::new(Cfg::default())
}
