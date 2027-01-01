//! The provider is a closed identifier, never a renderer-supplied path or endpoint.
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    #[default]
    Tavily,
    Exa,
}

impl Provider {
    pub fn id(self) -> &'static str {
        match self {
            Self::Tavily => "tavily",
            Self::Exa => "exa",
        }
    }

    pub fn channels(self) -> &'static [&'static str] {
        match self {
            Self::Tavily => &["search", "extract", "map", "crawl", "research"],
            Self::Exa => &["search", "contents"],
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Tavily => "Tavily",
            Self::Exa => "Exa",
        }
    }
}
