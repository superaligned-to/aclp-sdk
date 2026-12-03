use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OnError {
    Allow,

    Deny,
}

impl OnError {
    #[must_use]
    pub fn default_for(method: &str) -> Self {
        match method {
            "tool.requested" | "permission.requested" => OnError::Deny,
            _ => OnError::Allow,
        }
    }

    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            OnError::Allow => "allow",
            OnError::Deny => "deny",
        }
    }
}

#[cfg(test)]
mod tests {
    use super::OnError;

    #[test]
    fn only_tool_and_permission_guards_fail_closed_by_default() {
        assert_eq!(OnError::default_for("tool.requested"), OnError::Deny);
        assert_eq!(OnError::default_for("permission.requested"), OnError::Deny);

        for method in [
            "input.submitted",
            "model.requested",
            "client.registered",
            "client.updated",
            "interaction.requested",
        ] {
            assert_eq!(OnError::default_for(method), OnError::Allow, "{method}");
        }
    }

    #[test]
    fn configuration_spells_the_policy_in_lowercase() {
        let allow = serde_json::to_string(&OnError::Allow).expect("serializes");
        assert_eq!(allow, "\"allow\"");
        let deny: OnError = serde_json::from_str("\"deny\"").expect("parses");
        assert_eq!(deny, OnError::Deny);
        assert!(serde_json::from_str::<OnError>("\"open\"").is_err());
        assert_eq!(OnError::Deny.as_str(), "deny");
    }
}
