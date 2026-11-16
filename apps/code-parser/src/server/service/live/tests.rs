use std::fs;

use super::*;
use crate::incremental::TextEdit;
use crate::server::adapter::FileProjects;

struct Fixture {
    _directory: tempfile::TempDir,
    sources: PathBuf,
    live: Live,
}

fn fixture() -> Fixture {
    let directory = tempfile::tempdir().unwrap();
    let sources = directory.path().join("sources");
    let data = directory.path().join("projects");
    fs::create_dir_all(&sources).unwrap();
    fs::create_dir_all(data.join("demo")).unwrap();
    fs::write(sources.join("app.py"), "def run():\n    return 1\n").unwrap();
    let projects = Arc::new(FileProjects::new(data));
    let library = Library::new(projects.clone(), projects);
    library
        .save_source(
            "demo",
            &ProjectSource {
                root: sources.to_string_lossy().into_owned(),
                langs: vec!["python".into()],
                exclude: Vec::new(),
                gitignore: true,
                git: None,
                reference: None,
                database: None,
            },
        )
        .unwrap();
    Fixture {
        sources,
        live: Live::new(library),
        _directory: directory,
    }
}

/// "Downloads" the folder prepared by the test.
struct Copying(PathBuf);

impl GitFetcher for Copying {
    fn fetch(&self, _: &str, reference: Option<&str>, target: &Path) -> Result<(), String> {
        assert_eq!(reference, Some("main"));
        fs::create_dir_all(target).map_err(|error| error.to_string())?;
        for entry in fs::read_dir(&self.0).map_err(|error| error.to_string())? {
            let path = entry.map_err(|error| error.to_string())?.path();
            fs::copy(&path, target.join(path.file_name().unwrap()))
                .map_err(|error| error.to_string())?;
        }
        Ok(())
    }
}

#[tokio::test]
async fn opens_a_git_project_from_a_fresh_clone_that_lives_with_the_session() {
    let fixture = fixture();
    let library = fixture.live.inner.library.clone();
    library
        .save_source(
            "demo",
            &ProjectSource {
                root: "https://example.org/team/demo.git".into(),
                langs: vec!["python".into()],
                exclude: Vec::new(),
                gitignore: true,
                git: Some("https://example.org/team/demo.git".into()),
                reference: Some("main".into()),
                database: None,
            },
        )
        .unwrap();
    let live = Live::with_git(library, Arc::new(Copying(fixture.sources.clone())));

    let project = live.open("demo").await.unwrap();
    let text = project
        .read(|workspace| workspace.source("app.py").map(str::to_owned))
        .await;
    assert!(text.is_some_and(|text| text.contains("def run")));

    let clone = project._checkout.as_ref().unwrap().path().to_path_buf();
    assert!(clone.exists());
    drop(project);
    live.close("demo");
    assert!(!clone.exists());

    assert!(matches!(
        fixture.live.open("demo").await,
        Err(LiveError::Fetch(_))
    ));
}

#[tokio::test]
async fn opens_a_project_from_its_source_record() {
    let fixture = fixture();

    let project = fixture.live.open("demo").await.unwrap();
    let (nodes, again) = (
        project
            .read(|workspace| workspace.graph().nodes.len())
            .await,
        fixture.live.open("demo").await.unwrap(),
    );

    assert!(nodes >= 2);
    assert!(Arc::ptr_eq(&project, &again));
    assert!(matches!(
        fixture.live.open("missing").await,
        Err(LiveError::NoSource(_))
    ));
    assert!(matches!(
        fixture.live.open("../x").await,
        Err(LiveError::Project(_))
    ));
}

#[tokio::test]
async fn an_edit_is_broadcast_and_written_to_disk() {
    let fixture = fixture();
    let project = fixture.live.open("demo").await.unwrap();
    let mut events = fixture.live.subscribe();

    let change = fixture
        .live
        .mutate(&project, |workspace| {
            workspace.edit(
                "app.py",
                &[TextEdit {
                    start: 0,
                    end: 0,
                    text: "# edited\n".into(),
                }],
            )
        })
        .await
        .unwrap();

    let event = events.recv().await.unwrap();
    assert!(
        matches!(&*event, LiveEvent::Delta { project, change: heard }
            if project == "demo" && heard.revision == change.revision)
    );
    let text = fs::read_to_string(fixture.sources.join("app.py")).unwrap();
    assert!(text.starts_with("# edited\n"));
}

#[tokio::test]
async fn a_change_on_disk_is_noticed_by_the_watcher() {
    let fixture = fixture();
    let project = fixture.live.open("demo").await.unwrap();
    let mut events = fixture.live.subscribe();

    fs::write(fixture.sources.join("extra.py"), "LIMIT = 3\n").unwrap();

    let heard = tokio::time::timeout(Duration::from_secs(20), events.recv())
        .await
        .expect("the watcher reported nothing")
        .unwrap();
    let LiveEvent::Delta { change, .. } = &*heard else {
        panic!("expected a delta");
    };
    assert!(
        change
            .delta
            .nodes
            .iter()
            .any(|node| node.id == "extra::LIMIT")
    );
    assert_eq!(project.read(|workspace| workspace.files().len()).await, 2);
}

#[tokio::test]
async fn closing_a_session_tells_the_subscribers() {
    let fixture = fixture();
    fixture.live.open("demo").await.unwrap();
    let mut events = fixture.live.subscribe();

    fixture.live.close("demo");

    let event = events.recv().await.unwrap();
    assert!(matches!(&*event, LiveEvent::Reset { project } if project == "demo"));
}
