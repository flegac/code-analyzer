use std::fs;
use std::time::{Duration, Instant};

use super::*;
use crate::server::adapter::{FileProjects, MemorySecrets};
use crate::server::model::{Rights, Role};

/// Stands for the network: "downloads" a folder prepared by the test, and remembers where it put it.
struct Prepared {
    folder: PathBuf,
    fetched: Mutex<Option<(String, Option<String>, PathBuf)>>,
}

impl GitFetcher for Prepared {
    fn fetch(
        &self,
        uri: &str,
        reference: Option<&str>,
        target: &Path,
        _: bool,
    ) -> Result<(), String> {
        fs::create_dir_all(target).map_err(|error| error.to_string())?;
        for entry in fs::read_dir(&self.folder).map_err(|error| error.to_string())? {
            let path = entry.map_err(|error| error.to_string())?.path();
            fs::copy(&path, target.join(path.file_name().unwrap()))
                .map_err(|error| error.to_string())?;
        }
        *self.fetched.lock().unwrap() = Some((
            uri.to_owned(),
            reference.map(str::to_owned),
            target.to_path_buf(),
        ));
        Ok(())
    }
}

struct Unreachable;

impl GitFetcher for Unreachable {
    fn fetch(&self, _: &str, _: Option<&str>, _: &Path, _: bool) -> Result<(), String> {
        Err("git clone failed: could not resolve host".into())
    }
}

fn jobs_keeping(workspace: &Path, secrets: Arc<MemorySecrets>) -> Jobs {
    let projects = Arc::new(FileProjects::new(workspace.join("projects")));
    let library = Library::new(projects.clone(), projects);
    let live = Live::new(library.clone());
    Jobs::new(
        library,
        workspace.to_path_buf(),
        live,
        Arc::new(Unreachable),
        secrets,
        Config::default(),
        None,
    )
}

fn jobs_with(workspace: &Path, git: Arc<dyn GitFetcher>) -> Jobs {
    let projects = Arc::new(FileProjects::new(workspace.join("projects")));
    let library = Library::new(projects.clone(), projects);
    let live = Live::new(library.clone());
    Jobs::new(
        library,
        workspace.to_path_buf(),
        live,
        git,
        Arc::new(MemorySecrets::default()),
        Config::default(),
        None,
    )
}

fn jobs_in(workspace: &Path) -> Jobs {
    jobs_with(workspace, Arc::new(Unreachable))
}

fn request(root: &str) -> ParseRequest {
    ParseRequest {
        root: root.into(),
        ..ParseRequest::default()
    }
}

fn wait(jobs: &Jobs, id: &str) -> Job {
    let deadline = Instant::now() + Duration::from_secs(30);
    loop {
        let job = jobs.get(id).unwrap();
        if job.status != Status::Running || Instant::now() > deadline {
            return job;
        }
        thread::sleep(Duration::from_millis(20));
    }
}

#[test]
fn parses_a_folder_into_the_data_directory() {
    let workspace = tempfile::tempdir().unwrap();
    let sources = workspace.path().join("sources");
    fs::create_dir(&sources).unwrap();
    fs::write(sources.join("app.py"), "def run():\n    return 1\n").unwrap();
    let jobs = jobs_in(workspace.path());

    let started = jobs
        .start(&request("sources"), &Rights::of(Role::Local))
        .unwrap();
    let job = wait(&jobs, &started.id);

    assert_eq!(started.name, "sources");
    assert_eq!(job.status, Status::Done, "{}", job.log);
    assert!(
        workspace
            .path()
            .join("projects/sources/graph.json")
            .is_file()
    );
    assert_eq!(jobs.all().len(), 1);
}

#[test]
fn folder_names_become_project_names() {
    assert_eq!(Plan::project_name("my app (v2)"), "my-app--v2-");
    assert_eq!(Plan::project_name("_private"), "private");
    assert_eq!(Plan::project_name("---"), "");
}

#[test]
fn rejects_bad_requests() {
    let workspace = tempfile::tempdir().unwrap();
    fs::create_dir(workspace.path().join("sources")).unwrap();
    let jobs = jobs_in(workspace.path());

    let invalid = |request: ParseRequest| match jobs.start(&request, &Rights::of(Role::Local)) {
        Err(StartError::Invalid(message)) => message,
        other => panic!("expected an invalid request, got {other:?}"),
    };
    assert!(invalid(request("")).contains("required"));
    assert!(invalid(request("nowhere")).contains("is not a folder"));
    assert!(
        invalid(ParseRequest {
            name: Some("../escape".into()),
            ..request("sources")
        })
        .contains("not a valid project name")
    );
    assert!(
        invalid(ParseRequest {
            langs: vec!["cobol".into()],
            ..request("sources")
        })
        .contains("unknown language")
    );
}

#[test]
fn parses_a_git_repository_in_a_temporary_folder_that_is_deleted_afterwards() {
    let workspace = tempfile::tempdir().unwrap();
    let prepared = workspace.path().join("prepared");
    fs::create_dir(&prepared).unwrap();
    fs::write(prepared.join("app.py"), "def run():\n    return 1\n").unwrap();
    let git = Arc::new(Prepared {
        folder: prepared,
        fetched: Mutex::new(None),
    });
    let jobs = jobs_with(workspace.path(), git.clone());

    let started = jobs
        .start(
            &ParseRequest {
                git: Some("https://example.org/team/demo-app.git".into()),
                reference: Some("release/1.0".into()),
                ..ParseRequest::default()
            },
            &Rights::of(Role::Local),
        )
        .unwrap();
    let job = wait(&jobs, &started.id);

    assert_eq!(started.name, "demo-app");
    assert_eq!(job.status, Status::Done, "{}", job.log);
    assert!(
        workspace
            .path()
            .join("projects/demo-app/graph.json")
            .is_file()
    );
    let (uri, reference, target) = git.fetched.lock().unwrap().clone().unwrap();
    assert_eq!(uri, "https://example.org/team/demo-app.git");
    assert_eq!(reference.as_deref(), Some("release/1.0"));
    assert!(!target.exists(), "the clone is kept");
    let source = jobs.library.source("demo-app").unwrap().unwrap();
    assert_eq!(
        source.git.as_deref(),
        Some("https://example.org/team/demo-app.git")
    );
}

#[test]
fn a_repository_that_cannot_be_fetched_fails_the_job_with_the_reason() {
    let workspace = tempfile::tempdir().unwrap();
    let jobs = jobs_in(workspace.path());

    let started = jobs
        .start(
            &ParseRequest {
                git: Some("https://example.org/team/app".into()),
                ..ParseRequest::default()
            },
            &Rights::of(Role::Local),
        )
        .unwrap();
    let job = wait(&jobs, &started.id);

    assert_eq!(job.status, Status::Failed);
    assert!(job.log.contains("could not resolve host"), "{}", job.log);
    assert!(!workspace.path().join("projects/app").exists());
}

#[test]
fn only_https_repositories_are_taken() {
    let workspace = tempfile::tempdir().unwrap();
    let jobs = jobs_in(workspace.path());
    let invalid = |git: &str, reference: Option<&str>| {
        matches!(
            jobs.start(
                &ParseRequest {
                    git: Some(git.into()),
                    reference: reference.map(str::to_owned),
                    ..ParseRequest::default()
                },
                &Rights::of(Role::Local)
            ),
            Err(StartError::Invalid(_))
        )
    };

    assert!(invalid("file:///etc", None));
    assert!(invalid("ssh://host/team/app", None));
    assert!(invalid("git@github.com:team/app.git", None));
    assert!(invalid("https://", None));
    assert!(invalid("https://github.com", None));
    assert!(invalid("https://github.com/team/app with space", None));
    assert!(invalid(
        "https://github.com/team/app",
        Some("--upload-pack=evil")
    ));
    assert!(invalid("https://github.com/team/app", Some("a b")));
}

#[test]
fn repositories_give_their_name_to_the_project() {
    assert_eq!(
        Plan::repository_name("https://github.com/team/app.git"),
        "app"
    );
    assert_eq!(Plan::repository_name("https://github.com/team/app/"), "app");
    assert_eq!(
        Plan::repository_name("https://gitlab.com/g/sub/my_app?x=1#y"),
        "my_app"
    );
}

#[test]
fn rejects_a_missing_scip_index() {
    let workspace = tempfile::tempdir().unwrap();
    fs::create_dir(workspace.path().join("sources")).unwrap();
    let jobs = jobs_in(workspace.path());
    let request = ParseRequest {
        scip: vec!["index.scip".into()],
        ..request("sources")
    };

    assert!(matches!(
        jobs.start(&request, &Rights::of(Role::Local)),
        Err(StartError::Invalid(_))
    ));
}

#[test]
fn reads_the_data_model_of_a_database_and_keeps_its_address_without_the_password() {
    let workspace = tempfile::tempdir().unwrap();
    let connection = rusqlite::Connection::open(workspace.path().join("shop.db")).unwrap();
    connection
        .execute_batch("CREATE TABLE customer (id INTEGER PRIMARY KEY); CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER REFERENCES customer);")
        .unwrap();
    drop(connection);
    let jobs = jobs_in(workspace.path());

    let started = jobs
        .start(
            &ParseRequest {
                database: Some("sqlite://shop.db".into()),
                password: Some("unused".into()),
                ..ParseRequest::default()
            },
            &Rights::of(Role::Local),
        )
        .unwrap();
    let job = wait(&jobs, &started.id);

    assert_eq!(started.name, "shop");
    assert_eq!(job.status, Status::Done, "{}", job.log);
    assert!(
        job.log
            .contains("2 tables and views, 3 columns, 1 foreign keys"),
        "{}",
        job.log
    );
    let source = jobs.library.source("shop").unwrap().unwrap();
    assert!(
        source
            .database
            .as_deref()
            .is_some_and(|address| address.ends_with("/shop.db") && !address.contains("unused")),
        "{source:?}"
    );
    assert_eq!(
        jobs.library.entry("shop").unwrap().domain.as_deref(),
        Some(crate::datamodel::DOMAIN)
    );
}

#[test]
fn refuses_a_database_it_cannot_read() {
    let workspace = tempfile::tempdir().unwrap();
    let jobs = jobs_in(workspace.path());
    for address in ["sqlite://missing.db", "oracle://host/db"] {
        let request = ParseRequest {
            database: Some(address.into()),
            ..ParseRequest::default()
        };
        assert!(
            matches!(
                jobs.start(&request, &Rights::of(Role::Local)),
                Err(StartError::Invalid(_))
            ),
            "{address}"
        );
    }
}

mod stored_logins {
    use super::*;
    use crate::datamodel::Credentials;
    use crate::server::port::Secrets;

    fn database(address: &str) -> ParseRequest {
        ParseRequest {
            database: Some(address.to_owned()),
            ..ParseRequest::default()
        }
    }

    fn connection(jobs: &Jobs, request: &ParseRequest) -> String {
        match jobs.database(request).unwrap() {
            Some(Origin::Database(uri)) => uri.connection(),
            _ => panic!("a database was asked for"),
        }
    }

    fn keeping(user: &str, password: &str) -> (tempfile::TempDir, Jobs) {
        let workspace = tempfile::tempdir().unwrap();
        let secrets = Arc::new(MemorySecrets::default());
        secrets
            .set(
                "postgres://db.local/shop",
                &Credentials {
                    user: Some(user.to_owned()),
                    password: Some(password.to_owned()),
                },
            )
            .unwrap();
        let jobs = jobs_keeping(workspace.path(), secrets);
        (workspace, jobs)
    }

    #[test]
    fn a_request_with_no_login_takes_the_stored_one() {
        let (_workspace, jobs) = keeping("reader", "pw");
        assert_eq!(
            connection(&jobs, &database("postgres://db.local/shop")),
            "postgres://reader:pw@db.local/shop"
        );
    }

    #[test]
    fn a_user_alone_takes_the_password_stored_for_that_user_only() {
        let (_workspace, jobs) = keeping("reader", "pw");
        assert_eq!(
            connection(&jobs, &database("postgres://reader@db.local/shop")),
            "postgres://reader:pw@db.local/shop"
        );
        assert_eq!(
            connection(&jobs, &database("postgres://other@db.local/shop")),
            "postgres://other@db.local/shop"
        );
    }

    #[test]
    fn a_login_given_in_the_request_wins() {
        let (_workspace, jobs) = keeping("reader", "pw");
        let request = ParseRequest {
            user: Some("admin".into()),
            password: Some("new".into()),
            ..database("postgres://db.local/shop")
        };
        assert_eq!(
            connection(&jobs, &request),
            "postgres://admin:new@db.local/shop"
        );
    }

    #[test]
    fn nothing_is_stored_for_an_unknown_database() {
        let (_workspace, jobs) = keeping("reader", "pw");
        assert_eq!(
            connection(&jobs, &database("postgres://elsewhere/shop")),
            "postgres://elsewhere/shop"
        );
    }
}
