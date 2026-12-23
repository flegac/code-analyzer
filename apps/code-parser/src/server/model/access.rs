//! Who is calling, and what they may do. Every user works in a space of their own; guests share one.

use serde::Serialize;

/// The space of a server without authentication: the folders given on the command line.
pub const LOCAL_SPACE: &str = "local";
/// The one space every guest works in.
pub const GUEST_SPACE: &str = "guest";

/// What an identity provider says of a signed-in person.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Identity {
    pub issuer: String,
    /// The id of the person for that issuer, stable for good.
    pub subject: String,
    pub name: String,
    /// Only an address the provider has verified.
    pub email: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    /// The single user of a server without authentication.
    Local,
    Guest,
    User,
    Admin,
}

/// The caller of a request.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Principal {
    pub name: String,
    pub role: Role,
    #[serde(skip)]
    pub space: String,
}

impl Principal {
    pub fn local() -> Self {
        Self {
            name: "local".to_owned(),
            role: Role::Local,
            space: LOCAL_SPACE.to_owned(),
        }
    }

    pub fn guest() -> Self {
        Self {
            name: "guest".to_owned(),
            role: Role::Guest,
            space: GUEST_SPACE.to_owned(),
        }
    }

    pub fn rights(&self) -> Rights {
        Rights::of(self.role)
    }
}

/// What a role may do inside its own space. Nothing reaches the space of someone else.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Rights {
    /// Browse and parse the folders of the server, SCIP indexes included.
    pub server_files: bool,
    /// Read the data model of a database the server can reach.
    pub databases: bool,
    /// Change the layouts, filters, styles, plugins and project settings of the space.
    pub settings: bool,
    /// Delete a project, or parse again over one of the same name.
    pub delete: bool,
    /// Fetch repositories from private addresses of the server's network.
    pub private_network: bool,
    /// The most projects the space may hold; no limit when none.
    pub max_projects: Option<usize>,
}

impl Rights {
    pub fn of(role: Role) -> Self {
        let trusted = matches!(role, Role::Local | Role::Admin);
        let guest = role == Role::Guest;
        Self {
            server_files: trusted,
            databases: trusted,
            settings: !guest,
            delete: !guest,
            private_network: trusted,
            max_projects: match role {
                Role::Guest => Some(20),
                Role::User => Some(100),
                Role::Local | Role::Admin => None,
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_trusted_roles_reach_the_server_and_its_network() {
        for role in [Role::Guest, Role::User] {
            let rights = Rights::of(role);
            assert!(!rights.server_files && !rights.databases && !rights.private_network);
        }
        assert!(Rights::of(Role::Admin).databases);
        assert!(Rights::of(Role::Local).server_files);
    }

    #[test]
    fn a_guest_changes_nothing_that_others_see() {
        let rights = Rights::of(Role::Guest);
        assert!(!rights.settings && !rights.delete);
        assert!(rights.max_projects.is_some());
    }
}
