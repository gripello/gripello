package moderation

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5"

	"gripello/internal/platform"
	"gripello/internal/platform/events"
	"gripello/internal/platform/ids"
	"gripello/internal/platform/mail"
	"gripello/internal/platform/testapp"
)

type fixture struct {
	t       *testing.T
	app     *platform.App
	handler http.Handler
	users   map[string]string
	tokens  map[string]string
	gymA    string
	gymB    string
	route   string
}

func newFixture(t *testing.T) *fixture {
	t.Helper()
	t.Setenv("CAP_SECRET", "")
	app := testapp.App(t)
	Register(app)
	f := &fixture{t: t, app: app, handler: testapp.Handler(app), users: map[string]string{}, tokens: map[string]string{}}
	f.gymA = f.exec(`INSERT INTO gyms (id, slug, name, active) VALUES ($1, 'alpha', 'Alpha', true) RETURNING id`, ids.New())
	f.gymB = f.exec(`INSERT INTO gyms (id, slug, name, active) VALUES ($1, 'beta', 'Beta', true) RETURNING id`, ids.New())
	f.user("setterA", f.gymA, "manage_comments", "manage_routes")
	f.user("adminA", f.gymA, "manage_comments", "manage_reports", "manage_users")
	f.user("setterB", f.gymB, "manage_comments")
	f.user("adminB", f.gymB, "manage_comments", "manage_reports")
	f.user("climber", "")
	f.user("operator", "")
	f.exec(`UPDATE users SET platform_admin = true WHERE id = $1 RETURNING id`, f.users["operator"])
	hall := f.exec(`INSERT INTO locations (id, gym, name) VALUES ($1, $2, 'Hall') RETURNING id`, ids.New(), f.gymA)
	f.route = f.exec(`INSERT INTO routes (id, gym, name, grade, color, location) VALUES ($1, $2, 'Crimp', '6a', 'red', $3) RETURNING id`,
		ids.New(), f.gymA, hall)
	return f
}

func (f *fixture) exec(sql string, args ...any) string {
	f.t.Helper()
	var id string
	if err := f.app.DB.QueryRow(context.Background(), sql, args...).Scan(&id); err != nil {
		f.t.Fatalf("%s: %v", sql, err)
	}
	return id
}

func (f *fixture) count(sql string, args ...any) int {
	f.t.Helper()
	var n int
	if err := f.app.DB.QueryRow(context.Background(), sql, args...).Scan(&n); err != nil {
		f.t.Fatalf("%s: %v", sql, err)
	}
	return n
}

func (f *fixture) user(name, gym string, permissions ...string) {
	f.t.Helper()
	id := f.exec(`INSERT INTO users (id, username, firstname, email, token_key) VALUES ($1, $2, $2, $3, $4) RETURNING id`,
		ids.New(), name, strings.ToLower(name)+"@example.com", "key-"+name)
	if gym != "" {
		role := f.exec(`INSERT INTO roles (id, gym, name, permissions) VALUES ($1, $2, $3, $4) RETURNING id`, ids.New(), gym, name, permissions)
		f.exec(`INSERT INTO memberships (id, "user", gym, role) VALUES ($1, $2, $3, $4) RETURNING id`, ids.New(), id, gym, role)
	}
	token := testapp.Token(f.t, f.app, id, "key-"+name)
	f.users[name], f.tokens[name] = id, token
}

func (f *fixture) request(user, method, path, body string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(method, "/api"+path, strings.NewReader(body))
	request.Header.Set("Content-Type", "application/json")
	if user != "" {
		request.Header.Set("Authorization", f.tokens[user])
	}
	recorder := httptest.NewRecorder()
	f.handler.ServeHTTP(recorder, request)
	return recorder
}

func (f *fixture) call(user, method, path, body string, status int, contains ...string) map[string]any {
	f.t.Helper()
	recorder := f.request(user, method, path, body)
	if recorder.Code != status {
		f.t.Fatalf("%s %s as %q = %d, want %d: %s", method, path, user, recorder.Code, status, recorder.Body.String())
	}
	for _, part := range contains {
		if !strings.Contains(recorder.Body.String(), part) {
			f.t.Errorf("%s %s as %q: body lacks %s: %s", method, path, user, part, recorder.Body.String())
		}
	}
	out := map[string]any{}
	json.Unmarshal(recorder.Body.Bytes(), &out)
	return out
}

func (f *fixture) publish(topic, kind string, payload any, audience events.Audience) {
	f.t.Helper()
	err := pgx.BeginFunc(context.Background(), f.app.DB, func(tx pgx.Tx) error {
		return events.Publish(context.Background(), tx, topic, kind, payload, audience)
	})
	if err != nil {
		f.t.Fatal(err)
	}
}

// rating stores a review the way the ratings module does, including its rating.created event.
func (f *fixture) rating(user, comment string) string {
	f.t.Helper()
	route := f.route
	if f.count(`SELECT count(*) FROM ratings WHERE route_id = $1 AND "user" = $2`, f.route, f.users[user]) > 0 {
		route = f.exec(`INSERT INTO routes SELECT (jsonb_populate_record(r, jsonb_build_object('id', $1::text))).* FROM routes r WHERE id = $2 RETURNING id`, ids.New(), f.route)
	}
	id := f.exec(`INSERT INTO ratings (id, gym, route_id, "user", rating, comment) VALUES ($1, $2, $3, $4, 3, $5) RETURNING id`,
		ids.New(), f.gymA, route, f.users[user], comment)
	f.publish("rating.created", "rating.created", map[string]string{"id": id, "gym": f.gymA, "route": route, "user": f.users[user]}, events.Audience{})
	return id
}

func (f *fixture) editProfile() {
	f.t.Helper()
	climber := f.users["climber"]
	f.exec(`UPDATE users SET firstname = 'Rude' WHERE id = $1 RETURNING id`, climber)
	f.publish("user:"+climber, "user.updated", map[string]any{"record": map[string]string{"id": climber}, "changed": []string{"firstname"}},
		events.Audience{Users: []string{climber}})
}

func (f *fixture) gymChange(kind, id string) {
	f.publish("gym_changes:"+f.gymA, kind, map[string]any{"record": map[string]string{"id": id}}, events.Audience{Public: true})
}

func (f *fixture) find(kind, contentID string) (Item, bool) {
	it, err := itemOf(context.Background(), f.app.DB, kind, contentID)
	return it, err == nil
}

func (f *fixture) item(kind, contentID string) Item {
	f.t.Helper()
	testapp.WaitFor(f.t, func() bool { _, ok := f.find(kind, contentID); return ok })
	it, _ := f.find(kind, contentID)
	return it
}

func (f *fixture) notifications(kind, user string) int {
	return f.count(`SELECT count(*) FROM events WHERE kind = 'notify' AND payload->>'type' = $1 AND payload->'users' ? $2`, kind, f.users[user])
}

func (f *fixture) notificationURL(kind string) string {
	return f.exec(`SELECT payload->>'url' FROM events WHERE kind = 'notify' AND payload->>'type' = $1 ORDER BY id LIMIT 1`, kind)
}

func (f *fixture) notificationURLs(kind string) []string {
	rows, _ := f.app.DB.Query(context.Background(), `SELECT payload->>'url' FROM events WHERE kind = 'notify' AND payload->>'type' = $1 ORDER BY id`, kind)
	urls, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		f.t.Fatal(err)
	}
	return urls
}

func (f *fixture) report(contentType, contentID, reason string) string {
	f.t.Helper()
	return f.reportFrom(contentType, contentID, reason, "n@example.com", "de")
}

func (f *fixture) reportFrom(contentType, contentID, reason, email, language string) string {
	f.t.Helper()
	body := `{"content_type":"` + contentType + `","content_id":"` + contentID + `","reason":"` + reason +
		`","explanation":"Bad","notifier_name":"Nora","notifier_email":"` + email + `","good_faith":true,"language":"` + language + `"}`
	return f.call("", "POST", "/reports", body, http.StatusCreated)["id"].(string)
}

func (f *fixture) mailsTo(address string) []mail.Message {
	var to []mail.Message
	for _, m := range testapp.Mails(f.app) {
		if slices.Contains(m.To, address) {
			to = append(to, m)
		}
	}
	return to
}

func action(name string) string { return `{"action":"` + name + `","reason":"spam"}` }

func TestModerationQueuesAndHidesReviews(t *testing.T) {
	f := newFixture(t)
	silent := f.rating("setterB", "")
	rating := f.rating("climber", "buy pills")
	it := f.item("rating", rating)
	if _, ok := f.find("rating", silent); ok {
		t.Error("a rating without comment was queued")
	}
	if it.State != "unreviewed" || it.Gym != f.gymA || it.Author != f.users["climber"] {
		t.Fatalf("queued item = %+v", it)
	}
	url := "/moderation/" + it.ID

	f.call("climber", "POST", url, action("hide"), http.StatusNotFound)
	f.call("setterB", "POST", url, action("hide"), http.StatusNotFound)
	f.call("setterB", "GET", url, "", http.StatusNotFound)
	f.call("setterA", "GET", url, "", http.StatusOK)
	f.call("setterA", "POST", url, action("approve"), http.StatusOK, `"state":"approved"`)

	f.exec(`UPDATE ratings SET comment = 'buy more pills', created = '2020-01-02T00:00:00Z' WHERE id = $1 RETURNING id`, rating)
	f.gymChange("rating.updated", rating)
	testapp.WaitFor(t, func() bool { it, _ := f.find("rating", rating); return it.State == "unreviewed" })

	f.call("setterA", "POST", url, action("hide"), http.StatusOK, `"hidden_by":"gym"`)
	if f.count(`SELECT count(*) FROM events WHERE kind = $1 AND actor = $2`, KindContentHidden, f.users["setterA"]) != 1 {
		t.Error("the hide is not attributed to the moderator")
	}
	if f.count(`SELECT count(*) FROM ratings WHERE id = $1`, rating) != 0 {
		t.Error("hidden review is still public")
	}
	if f.count(`SELECT count(*) FROM events WHERE topic = $1 AND kind = 'rating.deleted'`, "gym_changes:"+f.gymA) != 1 {
		t.Error("hiding sent no rating.deleted gym change")
	}
	if f.count(`SELECT count(*) FROM events WHERE topic = 'moderation' AND kind = $1 AND payload->>'content_id' = $2`, KindContentHidden, rating) != 1 {
		t.Error("hiding sent no content.hidden event")
	}
	f.call("setterA", "POST", url, action("restore"), http.StatusOK, `"state":"approved"`)
	var comment, author string
	if err := f.app.DB.QueryRow(context.Background(), `SELECT comment, "user" FROM ratings WHERE id = $1`, rating).Scan(&comment, &author); err != nil ||
		comment != "buy more pills" || author != f.users["climber"] {
		t.Fatalf("restored review = %q by %q (%v)", comment, author, err)
	}
	if f.count(`SELECT count(*) FROM ratings WHERE id = $1 AND created = '2020-01-02T00:00:00Z'`, rating) != 1 {
		t.Error("restoring a review reset its creation date")
	}

	f.call("operator", "POST", url, action("hide"), http.StatusOK, `"hidden_by":"platform"`)
	f.call("setterA", "POST", url, action("restore"), http.StatusForbidden)
	f.call("operator", "POST", url, action("restore"), http.StatusOK)

	f.exec(`DELETE FROM ratings WHERE id = $1 RETURNING id`, rating)
	f.gymChange("rating.deleted", rating)
	testapp.WaitFor(t, func() bool { _, ok := f.find("rating", rating); return !ok })
}

func TestModerationQuarantinesFiles(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	video := f.exec(`INSERT INTO beta_videos (id, gym, route, "user", file) VALUES ($1, $2, $3, $4, 'beta.mp4') RETURNING id`,
		ids.New(), f.gymA, f.route, f.users["climber"])
	if err := f.app.Blob.Put(ctx, "beta_videos/"+video+"/beta.mp4", strings.NewReader("video")); err != nil {
		t.Fatal(err)
	}
	f.publish("beta.created", "beta.created", map[string]string{"id": video}, events.Audience{})
	url := "/moderation/" + f.item("beta_video", video).ID

	f.call("setterA", "POST", url, action("hide"), http.StatusOK)
	hidden := f.item("beta_video", video)
	if len(hidden.Files) != 1 || !f.exists("moderation_items/"+hidden.ID+"/beta.mp4") || f.exists("beta_videos/"+video+"/beta.mp4") {
		t.Fatalf("quarantined files = %v", hidden.Files)
	}
	f.call("setterA", "POST", url, action("restore"), http.StatusOK)
	if f.count(`SELECT count(*) FROM beta_videos WHERE id = $1 AND file = 'beta.mp4'`, video) != 1 || !f.exists("beta_videos/"+video+"/beta.mp4") {
		t.Fatal("restored beta lost its file")
	}
	if settled := f.item("beta_video", video); len(settled.Files) != 0 || f.exists("moderation_items/"+settled.ID+"/beta.mp4") {
		t.Errorf("restore left quarantined files: %v", settled.Files)
	}
}

func (f *fixture) exists(key string) bool {
	r, err := f.app.Blob.Open(context.Background(), key)
	if err != nil {
		return false
	}
	defer r.Close()
	_, err = io.ReadAll(r)
	return err == nil
}

func TestModerationOfProfilesIsPlatformOnly(t *testing.T) {
	f := newFixture(t)
	f.editProfile()
	item := f.item("profile", f.users["climber"])
	url := "/moderation/" + item.ID
	f.call("operator", "GET", "/moderation/cases?q=rude+climber", "", http.StatusOK, item.ID)
	if items := f.call("operator", "GET", "/moderation/cases?q=rude+nobody", "", http.StatusOK)["items"].([]any); len(items) != 0 {
		t.Errorf("every word must match, got %d cases", len(items))
	}
	if items := f.call("operator", "GET", "/moderation/cases?q=firstname", "", http.StatusOK)["items"].([]any); len(items) != 0 {
		t.Errorf("snapshot keys matched %d cases", len(items))
	}

	f.call("adminA", "POST", url, action("hide"), http.StatusNotFound)
	f.call("operator", "POST", url, action("hide"), http.StatusOK)
	if f.count(`SELECT count(*) FROM users WHERE id = $1 AND firstname = '' AND username = 'climber_' || id`, f.users["climber"]) != 1 {
		t.Error("hidden profile kept its name")
	}
	if got := f.notificationURL("content_hidden"); got != "/account/settings?tab=profile" {
		t.Errorf("content_hidden url = %s, want the profile settings", got)
	}
	f.call("operator", "POST", url, action("restore"), http.StatusOK)
	if f.count(`SELECT count(*) FROM users WHERE id = $1 AND firstname = 'Rude' AND username = 'climber'`, f.users["climber"]) != 1 {
		t.Error("restored profile lost its name")
	}
}

func TestPendingBetaNeedsTheGym(t *testing.T) {
	f := newFixture(t)
	f.exec(`INSERT INTO moderation_items (id, gym, content_type, content_id, author, state, snapshot) VALUES ($1, $2, 'beta_video', 'pendingbeta0001', $3, 'pending', $4) RETURNING id`,
		"pendingitem0001", f.gymA, f.users["climber"], map[string]any{"gym": f.gymA, "route": f.route, "url": "https://youtube.com/shorts/1"})
	url := "/moderation/pendingitem0001"

	f.call("operator", "POST", url, action("approve"), http.StatusForbidden)
	f.call("operator", "POST", url, action("hide"), http.StatusOK, `"hidden_by":"platform"`)
	f.call("operator", "POST", url, action("restore"), http.StatusOK, `"state":"pending"`)
	if f.count(`SELECT count(*) FROM beta_videos WHERE id = 'pendingbeta0001'`) != 0 {
		t.Fatal("restoring a pending upload published it")
	}
	f.call("setterA", "POST", url, action("approve"), http.StatusOK, `"state":"approved"`)
	if f.count(`SELECT count(*) FROM beta_videos WHERE id = 'pendingbeta0001' AND "user" = $1`, f.users["climber"]) != 1 {
		t.Fatal("approved beta missing")
	}
}

func TestReportsRaiseTheQueue(t *testing.T) {
	f := newFixture(t)
	rating := f.rating("climber", "spam")
	f.call("setterA", "POST", "/moderation/"+f.item("rating", rating).ID, action("approve"), http.StatusOK)
	f.report("rating", rating, "spam_fraud")
	f.report("rating", rating, "spam_fraud")
	if it := f.item("rating", rating); it.ReportsCount != 2 || it.State != "unreviewed" {
		t.Errorf("reported item = %d reports, %s", it.ReportsCount, it.State)
	}

	profileReport := f.report("profile", f.users["climber"], "harassment")
	var gym *string
	var link string
	f.app.DB.QueryRow(context.Background(), `SELECT gym, content_url FROM reports WHERE id = $1`, profileReport).Scan(&gym, &link)
	if gym != nil || link != "/climber?id="+f.users["climber"] {
		t.Errorf("profile report gym = %v, url = %q", gym, link)
	}
	if n := f.count(`SELECT count(*) FROM reports WHERE gym = $1 AND content_id = $2`, f.gymA, rating); n != 2 {
		t.Errorf("gym reports of the rating = %d", n)
	}
}

func TestReportsAreValidatedAndAcknowledged(t *testing.T) {
	f := newFixture(t)
	rating := f.rating("climber", "rude")
	f.call("", "POST", "/reports", `{"content_type":"rating","content_id":"`+rating+`","reason":"spam_fraud","explanation":"x","notifier_name":"N","notifier_email":"nope","good_faith":true}`, http.StatusBadRequest, "notifier_email")
	f.call("", "POST", "/reports", `{"content_type":"rating","content_id":"`+rating+`","reason":"spam_fraud","explanation":"x","notifier_name":"N","notifier_email":"n@example.com"}`, http.StatusBadRequest, "good_faith")
	f.call("", "POST", "/reports", `{"content_type":"task","content_id":"`+rating+`","reason":"spam_fraud","explanation":"x","notifier_name":"N","notifier_email":"n@example.com","good_faith":true}`, http.StatusBadRequest)
	f.exec(`UPDATE platform_config SET blocked_emails = '{spam.test}' RETURNING id`)
	f.call("", "POST", "/reports", `{"content_type":"rating","content_id":"`+rating+`","reason":"spam_fraud","explanation":"x","notifier_name":"N","notifier_email":"n@spam.test","good_faith":true}`, http.StatusBadRequest, "validation_email_blocked")

	report := f.report("rating", rating, "harassment")
	testapp.WaitFor(t, func() bool {
		return f.count(`SELECT count(*) FROM reports WHERE id = $1 AND receipt_sent`, report) == 1
	})
	var receipt, alert bool
	for _, m := range testapp.Mails(f.app) {
		receipt = receipt || slices.Contains(m.To, "n@example.com")
		alert = alert || slices.Contains(m.To, "admina@example.com")
	}
	if !receipt || !alert {
		t.Errorf("receipt sent %v, alert sent %v", receipt, alert)
	}
	if f.notifications("report_filed", "adminA") != 1 || f.notifications("report_filed", "setterA") != 0 {
		t.Error("report_filed went to the wrong people")
	}
	if got := f.notificationURL("report_filed"); got != "/alpha/manage/moderation?case="+f.item("rating", rating).ID {
		t.Errorf("report_filed url = %s, want the case", got)
	}
	var snapshot, link string
	f.app.DB.QueryRow(context.Background(), `SELECT content_snapshot, content_url FROM reports WHERE id = $1`, report).Scan(&snapshot, &link)
	if snapshot != "rude" || link != "/route?id="+f.route+"#comment-"+rating {
		t.Errorf("report snapshot %q, url %q", snapshot, link)
	}
	other := f.report("rating", rating, "other")
	if f.count(`SELECT count(*) FROM events WHERE kind = 'notify' AND payload->>'type' = 'report_filed_platform'`) != 1 {
		t.Errorf("reason other escalated to the platform (%s)", other)
	}
}

func TestRemovingReportedContentHidesIt(t *testing.T) {
	f := newFixture(t)
	rating := f.rating("climber", "hate")
	report := f.report("rating", rating, "hate_speech")
	if f.notifications("report_filed_platform", "operator") != 1 {
		t.Error("platform admin got no escalation")
	}
	if got := f.notificationURL("report_filed_platform"); got != "/platform/moderation?case="+f.item("rating", rating).ID {
		t.Errorf("report_filed_platform url = %s, want the case", got)
	}
	url := "/moderation/" + f.item("rating", rating).ID
	removal := `{"action":"hide","reason":"hate speech"}`

	f.call("adminB", "POST", url, removal, http.StatusNotFound)
	f.call("adminB", "GET", url, "", http.StatusNotFound)
	if items := f.call("adminB", "GET", "/moderation/cases?gym=beta", "", http.StatusOK)["items"].([]any); len(items) != 0 {
		t.Errorf("another gym's inbox lists %d cases", len(items))
	}
	f.call("adminA", "POST", url, removal, http.StatusOK)
	if f.count(`SELECT count(*) FROM ratings WHERE id = $1`, rating) != 0 {
		t.Error("removed review is still public")
	}
	f.call("", "POST", "/reports", `{"content_type":"rating","content_id":"`+rating+`","reason":"spam_fraud","explanation":"x","notifier_name":"N","notifier_email":"late@example.com","good_faith":true}`,
		http.StatusBadRequest)
	if it := f.item("rating", rating); it.State != "hidden" || it.Reason != "hate speech" || it.ReviewedBy != f.users["adminA"] {
		t.Errorf("hidden item = %+v", it)
	}
	if f.count(`SELECT count(*) FROM reports WHERE id = $1 AND status = 'actioned' AND decision = 'content_removed'`, report) != 1 {
		t.Error("report not actioned")
	}
	if f.notifications("content_hidden", "climber") != 1 {
		t.Error("author not informed")
	}
	if got := f.notificationURL("content_hidden"); got != "/route?id="+f.route {
		t.Errorf("content_hidden url = %s, want the review's route", got)
	}
	testapp.WaitFor(t, func() bool {
		return f.count(`SELECT count(*) FROM reports WHERE id = $1 AND notified_at IS NOT NULL`, report) == 1
	})
}

func TestPremoderatedUploadsWaitForTheGym(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	video := ids.New()
	staged := "moderation_items/" + video + "/beta.mp4"
	if err := f.app.Blob.Put(ctx, staged, strings.NewReader("video")); err != nil {
		t.Fatal(err)
	}
	f.publish("beta.pending", "beta.pending", map[string]string{"id": video, "gym": f.gymA, "route": f.route, "user": f.users["climber"], "file": "beta.mp4", "file_key": staged}, events.Audience{})
	pending := f.item("beta_video", video)
	testapp.WaitFor(t, func() bool { return !f.exists(staged) })
	if pending.State != "pending" || len(pending.Files) != 1 || !f.exists("moderation_items/"+pending.ID+"/beta.mp4") || f.exists("beta_videos/"+video+"/beta.mp4") {
		t.Fatalf("held upload = %+v", pending)
	}
	if f.count(`SELECT count(*) FROM beta_videos`) != 0 {
		t.Fatal("a held upload was published")
	}
	if f.notifications("moderation_pending", "setterA") != 1 {
		t.Error("gym staff got no pending notice")
	}
	if got := f.notificationURL("moderation_pending"); got != "/alpha/manage/moderation?case="+pending.ID {
		t.Errorf("moderation_pending url = %s, want the case", got)
	}
	f.call("setterA", "POST", "/moderation/"+pending.ID, action("approve"), http.StatusOK)
	if f.count(`SELECT count(*) FROM beta_videos WHERE id = $1 AND "user" = $2 AND gym = $3 AND file = 'beta.mp4'`, video, f.users["climber"], f.gymA) != 1 ||
		!f.exists("beta_videos/"+video+"/beta.mp4") {
		t.Fatal("approved upload missing")
	}
	if f.notifications("beta_approved", "climber") != 1 {
		t.Error("author got no approval notice")
	}
	if got := f.notificationURL("beta_approved"); got != "/route?id="+f.route+"#beta-"+video {
		t.Errorf("beta_approved url = %s, want the beta on its route", got)
	}
	if f.count(`SELECT count(*) FROM events WHERE topic = 'beta.created'`) != 1 || f.count(`SELECT count(*) FROM events WHERE kind = 'beta.created' AND topic LIKE 'gym_changes:%'`) != 2 {
		t.Error("approval sent no beta.created events")
	}
	if it := f.item("beta_video", video); it.State != "approved" {
		t.Errorf("the beta.created event reopened the case: %s", it.State)
	}
}

func TestRejectedUploadsAreDropped(t *testing.T) {
	f := newFixture(t)
	video := ids.New()
	f.publish("beta.pending", "beta.pending", map[string]string{"id": video, "gym": f.gymA, "route": f.route, "user": f.users["climber"], "url": "https://youtube.com/shorts/2"}, events.Audience{})
	url := "/moderation/" + f.item("beta_video", video).ID
	f.call("setterA", "POST", url, `{"action":"reject"}`, http.StatusBadRequest)
	f.call("operator", "POST", url, action("reject"), http.StatusForbidden)
	f.call("setterA", "POST", url, action("reject"), http.StatusOK)
	if _, ok := f.find("beta_video", video); ok || f.notifications("beta_rejected", "climber") != 1 {
		t.Error("rejected upload kept or author not told")
	}
	if got := f.notificationURL("beta_rejected"); got != "/route?id="+f.route {
		t.Errorf("beta_rejected url = %s, want the route", got)
	}
}

func TestQuarantineExpires(t *testing.T) {
	f := newFixture(t)
	old := f.exec(`INSERT INTO moderation_items (id, gym, content_type, content_id, state, reviewed_at) VALUES ($1, $2, 'rating', 'oldrating000001', 'hidden', now() - interval '181 days') RETURNING id`, ids.New(), f.gymA)
	recent := f.exec(`INSERT INTO moderation_items (id, gym, content_type, content_id, state, reviewed_at) VALUES ($1, $2, 'rating', 'newrating000001', 'hidden', now() - interval '1 day') RETURNING id`, ids.New(), f.gymA)
	m := &module{app: f.app}
	if err := m.pruneQuarantine(context.Background()); err != nil {
		t.Fatal(err)
	}
	if f.count(`SELECT count(*) FROM moderation_items WHERE id = $1`, old) != 0 || f.count(`SELECT count(*) FROM moderation_items WHERE id = $1`, recent) != 1 {
		t.Error("retention pruned the wrong items")
	}
}

func TestDecidedReportsExpireAfterThreeYears(t *testing.T) {
	f := newFixture(t)
	rating := f.rating("climber", "rude")
	old, recent, open := f.report("rating", rating, "harassment"), f.report("rating", rating, "harassment"), f.report("rating", rating, "spam_fraud")
	f.exec(`UPDATE reports SET status = 'rejected', decided_at = now() - interval '3 years 1 day' WHERE id = $1 RETURNING id`, old)
	f.exec(`UPDATE reports SET status = 'rejected', decided_at = now() - interval '2 years' WHERE id = $1 RETURNING id`, recent)
	f.exec(`UPDATE reports SET created = now() - interval '5 years' WHERE id = $1 RETURNING id`, open)
	if err := (&module{app: f.app}).pruneReports(context.Background()); err != nil {
		t.Fatal(err)
	}
	if f.count(`SELECT count(*) FROM reports WHERE id = ANY ($1)`, []string{old, recent, open}) != 2 || f.count(`SELECT count(*) FROM reports WHERE id = $1`, old) != 0 {
		t.Error("retention pruned the wrong reports")
	}
}

func TestDecisionsCloseReports(t *testing.T) {
	f := newFixture(t)
	rating := f.rating("climber", "rude")
	first, second := f.report("rating", rating, "harassment"), f.report("rating", rating, "harassment")
	url := "/moderation/" + f.item("rating", rating).ID

	f.call("setterA", "POST", url, `{"action":"hide","reason":"  "}`, http.StatusBadRequest)
	f.call("setterA", "POST", url, `{"action":"approve"}`, http.StatusOK)
	for _, report := range []string{first, second} {
		if f.count(`SELECT count(*) FROM reports WHERE id = $1 AND status = 'rejected' AND decision = 'content_kept' AND decided_by = $2`, report, f.users["setterA"]) != 1 {
			t.Errorf("report %s not kept", report)
		}
	}
	if f.notifications("report_decided_kept", "adminA") != 2 {
		t.Error("report handlers not told about the decision")
	}
	caseURL := "/alpha/manage/moderation?case=" + f.item("rating", rating).ID
	if got := f.notificationURLs("report_decided_kept"); !slices.Equal(got, []string{caseURL, caseURL}) {
		t.Errorf("report_decided_kept urls = %v, want the case", got)
	}

	third := f.report("rating", rating, "harassment")
	f.call("setterA", "POST", url, action("hide"), http.StatusOK)
	if n := f.count(`SELECT count(*) FROM reports WHERE id = ANY($1) AND status = 'rejected' AND decision = 'content_kept'
		AND notifier_email = 'n@example.com' AND content_snapshot = 'rude'`, []string{first, second}); n != 2 {
		t.Errorf("a later hide rewrote %d decided reports", 2-n)
	}
	if f.count(`SELECT count(*) FROM reports WHERE id = $1 AND status = 'actioned' AND decision_reason = 'spam'`, third) != 1 {
		t.Error("hidden report not actioned")
	}
	if got := f.notificationURLs("report_decided_removed"); !slices.Equal(got, []string{caseURL}) {
		t.Errorf("report_decided_removed urls = %v, want the case", got)
	}
	testapp.WaitFor(t, func() bool { return f.count(`SELECT count(*) FROM reports WHERE notified_at IS NOT NULL`) == 3 })
}

func TestInboxContextAndSummary(t *testing.T) {
	f := newFixture(t)
	rating := f.rating("climber", "spam")
	f.report("rating", rating, "spam_fraud")
	url := "/moderation/" + f.item("rating", rating).ID
	f.call("setterA", "GET", url, "", http.StatusOK,
		`"route":{"id":"`+f.route+`","name":"Crimp"`, `"reason":"spam_fraud","explanation":"","notifier_name":""`, `"history":{"items":1,"hidden":0}`, `"gym_name":"Alpha"`)
	f.call("adminA", "GET", url, "", http.StatusOK, `"explanation":"Bad","notifier_name":"Nora"`)
	f.call("setterA", "GET", "/moderation/summary?gym="+f.gymA, "", http.StatusOK, `"decide":1`)
	f.call("setterB", "GET", "/moderation/summary?gym="+f.gymA, "", http.StatusForbidden)
	f.call("setterA", "GET", "/moderation/summary", "", http.StatusForbidden)
	f.call("operator", "GET", "/moderation/summary", "", http.StatusOK, `"legal_reports":1`, `"open":1`)

	list := f.call("setterA", "GET", "/moderation/cases?gym=alpha&state=unreviewed", "", http.StatusOK)
	if items, _ := list["items"].([]any); len(items) != 1 {
		t.Errorf("inbox = %v", list)
	}
	latest := f.rating("adminA", "latest")
	f.item("rating", latest)
	newest := f.call("setterA", "GET", "/moderation/cases?gym=alpha&sort=newest&limit=1&total=true", "", http.StatusOK)
	if items, _ := newest["items"].([]any); len(items) != 1 || items[0].(map[string]any)["content_id"] != latest || newest["total"] != float64(2) {
		t.Errorf("newest page = %v", newest)
	}
	if _, ok := list["total"]; ok {
		t.Error("total sent without total=true")
	}
	f.call("setterA", "GET", "/moderation/cases?gym=alpha&sort=author", "", http.StatusBadRequest)
	f.call("setterA", "GET", "/moderation/cases", "", http.StatusForbidden)
	f.call("setterB", "GET", "/moderation/cases?gym=alpha", "", http.StatusForbidden)
	f.call("setterA", "GET", "/moderation/cases?gym=nosuchgym", "", http.StatusNotFound)
	if items := f.call("operator", "GET", "/moderation/cases?gym=nosuchgym", "", http.StatusOK)["items"].([]any); len(items) != 0 {
		t.Errorf("unknown gym filter listed %d cases", len(items))
	}
	f.call("operator", "GET", "/moderation/cases?queue=platform&state=unreviewed", "", http.StatusOK, rating)
	if f.count(`SELECT count(*) FROM events WHERE topic = $1 AND audience->>'gym_perm' = $2 AND audience->'platform_admins' = 'true'`, "moderation:"+f.gymA, f.gymA+":manage_comments") == 0 ||
		f.count(`SELECT count(*) FROM events WHERE topic = 'moderation:platform' AND audience->'platform_admins' = 'true'`) == 0 {
		t.Error("inbox got no realtime events")
	}
}

func TestHidingAllContentOfAnAuthor(t *testing.T) {
	f := newFixture(t)
	rating := f.rating("climber", "buy now")
	f.item("rating", rating)
	video := f.exec(`INSERT INTO beta_videos (id, gym, route, "user", url) VALUES ($1, $2, $3, $4, 'https://youtube.com/shorts/9') RETURNING id`,
		ids.New(), f.gymA, f.route, f.users["climber"])
	hide := "/moderation/authors/" + f.users["climber"] + "/hide"

	f.call("adminA", "POST", hide, `{"reason":"spam"}`, http.StatusForbidden)
	f.call("operator", "POST", hide, `{"reason":""}`, http.StatusBadRequest)
	f.call("operator", "POST", hide, `{"reason":"spam"}`, http.StatusOK, `"hidden":2`)
	if f.count(`SELECT count(*) FROM ratings WHERE id = $1`, rating)+f.count(`SELECT count(*) FROM beta_videos WHERE id = $1`, video) != 0 {
		t.Error("content is still public")
	}
	if f.notifications("content_hidden", "climber") != 1 {
		t.Error("author should get one hide notice for the whole batch")
	}
	if mails := f.mailsTo("climber@example.com"); len(mails) != 1 {
		t.Errorf("author got %d statements for the batch, want 1", len(mails))
	}
	if got := f.notificationURL("content_hidden"); got != "/" {
		t.Errorf("batch content_hidden url = %s, want the start page", got)
	}
}

func TestReportedRoutesAreArchivedOnHide(t *testing.T) {
	f := newFixture(t)
	f.report("route", f.route, "ip_infringement")
	url := "/moderation/" + f.item("route", f.route).ID
	f.call("setterA", "POST", url, action("hide"), http.StatusOK)
	if f.count(`SELECT count(*) FROM routes WHERE id = $1 AND archived AND archived_at IS NOT NULL AND name = '' AND comment = ''`, f.route) != 1 {
		t.Error("hidden route keeps its text on the wall")
	}
	if f.count(`SELECT count(*) FROM events WHERE topic = 'route.archived'`) != 1 || f.count(`SELECT count(*) FROM events WHERE kind = 'route.updated'`) != 1 {
		t.Error("archiving sent no route events")
	}
	f.call("setterA", "POST", url, action("restore"), http.StatusOK)
	if f.count(`SELECT count(*) FROM routes WHERE id = $1 AND NOT archived AND archived_at IS NULL AND name = 'Crimp'`, f.route) != 1 {
		t.Error("restored route stays archived or lost its name")
	}
}

func TestAnonymousReviewersStayAnonymousToGymStaff(t *testing.T) {
	f := newFixture(t)
	f.exec(`UPDATE users SET reviews_anonymous = true WHERE id = $1 RETURNING id`, f.users["climber"])
	rating := f.rating("climber", "meh")
	url := "/moderation/" + f.item("rating", rating).ID
	if body := f.request("setterA", "GET", url, "").Body.String(); strings.Contains(body, f.users["climber"]) {
		t.Errorf("gym staff learn the anonymous author: %s", body)
	}
	f.call("operator", "GET", url, "", http.StatusOK, `"author":{"id":"`+f.users["climber"]+`"`)
}

func TestOpeningACaseForOlderContent(t *testing.T) {
	f := newFixture(t)
	rating := f.exec(`INSERT INTO ratings (id, gym, route_id, "user", comment) VALUES ($1, $2, $3, $4, 'old') RETURNING id`,
		ids.New(), f.gymA, f.route, f.users["climber"])
	body := `{"content_type":"rating","content_id":"` + rating + `"}`

	f.call("setterB", "POST", "/moderation/cases", body, http.StatusNotFound)
	f.call("climber", "POST", "/moderation/cases", body, http.StatusNotFound)
	f.call("setterA", "POST", "/moderation/cases", `{"content_type":"seasons","content_id":"x"}`, http.StatusBadRequest)
	f.call("setterA", "POST", "/moderation/cases", body, http.StatusOK, `"state":"unreviewed"`)
	opened := f.item("rating", rating)
	f.call("operator", "POST", "/moderation/cases", body, http.StatusOK, `"id":"`+opened.ID+`"`)

	task := f.exec(`INSERT INTO tasks (id, gym, kind, priority, status, route, description, reporter) VALUES ($1, $2, 'defect', 2, 'open', $3, 'insult', $4) RETURNING id`,
		ids.New(), f.gymA, f.route, f.users["climber"])
	url := "/moderation/" + f.call("setterA", "POST", "/moderation/cases", `{"content_type":"task","content_id":"`+task+`"}`, http.StatusOK)["id"].(string)
	f.call("setterA", "POST", url, action("hide"), http.StatusOK)
	if f.count(`SELECT count(*) FROM tasks WHERE id = $1 AND description = ''`, task) != 1 {
		t.Error("hidden task kept its description")
	}
}

func TestLongReviewsStillGetACase(t *testing.T) {
	f := newFixture(t)
	rating := f.rating("climber", strings.Repeat("<&", 2500))
	it := f.item("rating", rating)
	if _, ok := it.Snapshot["user"]; ok {
		t.Error("snapshot keeps the author")
	}
	f.call("setterA", "POST", "/moderation/"+it.ID, action("hide"), http.StatusOK)
	f.call("setterA", "POST", "/moderation/"+it.ID, action("restore"), http.StatusOK)
	if f.count(`SELECT count(*) FROM ratings WHERE id = $1 AND "user" = $2`, rating, f.users["climber"]) != 1 {
		t.Error("restored review lost its author")
	}
}

func TestEditingAHiddenProfileIsReHidden(t *testing.T) {
	f := newFixture(t)
	f.editProfile()
	it := f.item("profile", f.users["climber"])
	f.call("operator", "POST", "/moderation/"+it.ID, action("hide"), http.StatusOK)
	if state := f.item("profile", f.users["climber"]).State; state != "hidden" {
		t.Fatalf("hiding reopened the case: %s", state)
	}
	climber := f.users["climber"]
	f.exec(`UPDATE users SET firstname = 'Ruder' WHERE id = $1 RETURNING id`, climber)
	f.publish("user:"+climber, "user.updated", map[string]any{"record": map[string]string{"id": climber}, "changed": []string{"firstname"}},
		events.Audience{Users: []string{climber}})
	testapp.WaitFor(t, func() bool {
		return f.count(`SELECT count(*) FROM users WHERE id = $1 AND firstname = ''`, climber) == 1
	})
	if again := f.item("profile", f.users["climber"]); again.State != "hidden" || again.HiddenBy == "" {
		t.Fatalf("edit of a hidden profile reopened the case: %s/%s", again.State, again.HiddenBy)
	}
}

func TestReportsAlwaysGetADecision(t *testing.T) {
	f := newFixture(t)
	f.call("", "POST", "/reports", `{"content_type":"rating","content_id":"missing00000000","reason":"spam_fraud","explanation":"x","notifier_name":"N","notifier_email":"n@example.com","good_faith":true}`,
		http.StatusBadRequest, "does not exist")

	rating := f.rating("climber", "gone soon")
	f.report("rating", rating, "spam_fraud")
	f.exec(`DELETE FROM ratings WHERE id = $1 RETURNING id`, rating)
	f.gymChange("rating.deleted", rating)
	testapp.WaitFor(t, func() bool {
		return f.count(`SELECT count(*) FROM reports WHERE content_id = $1 AND status = 'actioned'`, rating) == 1
	})
	if got := f.notificationURL("report_decided_removed"); got != "/alpha/manage/moderation" {
		t.Errorf("deleted content's report_decided_removed url = %s, want the inbox (the case is gone)", got)
	}

	f.editProfile()
	f.call("operator", "POST", "/moderation/"+f.item("profile", f.users["climber"]).ID, action("hide"), http.StatusOK)
	f.report("profile", f.users["climber"], "spam_fraud")
	if f.count(`SELECT count(*) FROM reports WHERE content_id = $1 AND status = 'open'`, f.users["climber"]) != 0 {
		t.Error("a report on hidden content stayed open")
	}
}

func TestOnlyThePlatformFiltersCasesByAuthor(t *testing.T) {
	f := newFixture(t)
	f.item("rating", f.rating("climber", "x"))
	f.call("setterA", "GET", "/moderation/cases?gym=alpha&author="+f.users["climber"], "", http.StatusForbidden)
	list := f.call("operator", "GET", "/moderation/cases?author="+f.users["climber"], "", http.StatusOK)
	if items, _ := list["items"].([]any); len(items) != 1 {
		t.Errorf("author cases = %v", list)
	}
}

func TestConcurrentDecisionsApplyOnce(t *testing.T) {
	f := newFixture(t)
	f.editProfile()
	it := f.item("profile", f.users["climber"])
	codes := make(chan int, 2)
	var wait sync.WaitGroup
	for range 2 {
		wait.Go(func() { codes <- f.request("operator", "POST", "/moderation/"+it.ID, action("hide")).Code })
	}
	wait.Wait()
	close(codes)
	var results []int
	for code := range codes {
		results = append(results, code)
	}
	slices.Sort(results)
	if !slices.Equal(results, []int{http.StatusOK, http.StatusForbidden}) {
		t.Fatalf("concurrent hides answered %v, want one success and one refusal", results)
	}
	if hidden := f.item("profile", f.users["climber"]); hidden.Snapshot["firstname"] != "Rude" {
		t.Errorf("the losing request overwrote the quarantine: %v", hidden.Snapshot["firstname"])
	}
	if f.notifications("content_hidden", "climber") != 1 {
		t.Error("author should get one hide notice")
	}
}

func (f *fixture) hiddenCase(kind, contentID string) {
	f.t.Helper()
	f.exec(`INSERT INTO moderation_items (id, gym, content_type, content_id, snapshot, files, state, hidden_by)
		VALUES ($1, $2, $3, $4, '{}', '{}', 'hidden', 'platform') RETURNING id`, ids.New(), f.gymA, kind, contentID)
}

func (f *fixture) entry() string {
	f.t.Helper()
	location := f.exec(`SELECT location FROM routes WHERE id = $1`, f.route)
	competition := f.exec(`INSERT INTO competitions (id, gym, name, location, status, starts_at, ends_at, scoring_format, discipline)
		VALUES ($1, $2, 'Jam', $3, 'open', now(), now() + interval '1 hour', 'dynamic', 'boulder') RETURNING id`, ids.New(), f.gymA, location)
	category := f.exec(`INSERT INTO competition_categories (id, competition, name) VALUES ($1, $2, 'Open') RETURNING id`, ids.New(), competition)
	return f.exec(`INSERT INTO competition_entries (id, competition, "user", category, display_name, birth_year, status)
		VALUES ($1, $2, $3, $4, 'Rude', 1990, 'registered') RETURNING id`, ids.New(), competition, f.users["climber"], category)
}

func TestContentShownAgainIsHiddenAgain(t *testing.T) {
	f := newFixture(t)
	f.hiddenCase("route", f.route)
	f.gymChange("route.updated", f.route)
	testapp.WaitFor(t, func() bool { return f.count(`SELECT count(*) FROM routes WHERE id = $1 AND archived`, f.route) == 1 })

	task := f.exec(`INSERT INTO tasks (id, gym, kind, priority, status, route, description, photo, reporter)
		VALUES ($1, $2, 'defect', 2, 'open', $3, 'insult', 'p.png', $4) RETURNING id`, ids.New(), f.gymA, f.route, f.users["climber"])
	if err := f.app.Blob.Put(context.Background(), "tasks/"+task+"/p.png", strings.NewReader("x")); err != nil {
		t.Fatal(err)
	}
	f.hiddenCase("task", task)
	f.publish("tasks:"+f.gymA, "task.updated", map[string]any{"action": "update", "record": map[string]string{"id": task}}, events.Audience{})
	testapp.WaitFor(t, func() bool {
		return f.count(`SELECT count(*) FROM tasks WHERE id = $1 AND description = '' AND photo = ''`, task) == 1
	})
	testapp.WaitFor(t, func() bool { return !f.exists("tasks/" + task + "/p.png") })

	entry := f.entry()
	f.hiddenCase("competition_entry", entry)
	f.publish("competition_changes:x", "competition.changed", map[string]any{"kind": "entries", "entry": entry}, events.Audience{})
	testapp.WaitFor(t, func() bool {
		return f.count(`SELECT count(*) FROM competition_entries WHERE id = $1 AND hidden`, entry) == 1
	})
}

func TestCasesFollowDeletedEntriesAndRoutes(t *testing.T) {
	f := newFixture(t)
	entry := f.entry()
	rating := f.rating("climber", "meh")
	f.item("rating", rating)
	f.call("operator", "POST", "/moderation/cases", `{"content_type":"competition_entry","content_id":"`+entry+`"}`, http.StatusOK)

	f.exec(`DELETE FROM competition_entries WHERE id = $1 RETURNING id`, entry)
	f.publish("entry.deleted", "entry.deleted", map[string]string{"id": entry}, events.Audience{})
	f.exec(`DELETE FROM routes WHERE id = $1 RETURNING id`, f.route)
	f.gymChange("route.deleted", f.route)
	testapp.WaitFor(t, func() bool {
		return f.count(`SELECT count(*) FROM moderation_items WHERE content_id IN ($1, $2)`, entry, rating) == 0
	})
}

func TestHidingAnAuthorSkipsVanishedContent(t *testing.T) {
	f := newFixture(t)
	gone := f.rating("climber", "spam")
	f.item("rating", gone)
	f.exec(`DELETE FROM ratings WHERE id = $1 RETURNING id`, gone)
	kept := f.rating("climber", "more spam")
	f.item("rating", kept)
	f.call("operator", "POST", "/moderation/authors/"+f.users["climber"]+"/hide", `{"reason":"spam"}`, http.StatusOK, `"hidden":1`)
}

func TestReportAddressGetsNoNotifierIdentity(t *testing.T) {
	f := newFixture(t)
	f.exec(`UPDATE gyms SET report_email = 'desk@example.com', contact_email = 'public@example.com' WHERE id = $1 RETURNING id`, f.gymA)
	report := f.report("rating", f.rating("climber", "rude"), "harassment")
	testapp.WaitFor(t, func() bool {
		return f.count(`SELECT count(*) FROM reports WHERE id = $1 AND receipt_sent`, report) == 1
	})
	testapp.WaitFor(t, func() bool {
		var desk, handler bool
		for _, m := range testapp.Mails(f.app) {
			desk = desk || slices.Contains(m.To, "desk@example.com")
			handler = handler || slices.Contains(m.To, "admina@example.com")
		}
		return desk && handler
	})
	caseURL := "/alpha/manage/moderation?case=" + f.item("rating", f.exec(`SELECT content_id FROM reports WHERE id = $1`, report)).ID
	for _, m := range testapp.Mails(f.app) {
		if (slices.Contains(m.To, "desk@example.com") || slices.Contains(m.To, "admina@example.com")) && !strings.Contains(m.Text, caseURL) {
			t.Errorf("report alert to %v does not link the case %s", m.To, caseURL)
		}
		if slices.Contains(m.To, "desk@example.com") && strings.Contains(m.Text, "n@example.com") {
			t.Error("report address got the notifier's e-mail")
		}
		if slices.Contains(m.To, "public@example.com") {
			t.Error("the public contact address got a report alert")
		}
		if slices.Contains(m.To, "admina@example.com") && !strings.Contains(m.Text, "n@example.com") {
			t.Error("report handler lost the notifier's e-mail")
		}
	}
}

func (f *fixture) events(topic, kind string) int {
	return f.count(`SELECT count(*) FROM events WHERE topic = $1 AND kind = $2`, topic, kind)
}

func TestHidingAndRestoringTellTheOwningModules(t *testing.T) {
	f := newFixture(t)
	entry := f.entry()
	competition := f.exec(`SELECT competition FROM competition_entries WHERE id = $1`, entry)
	task := f.exec(`INSERT INTO tasks (id, gym, kind, priority, status, route, description, reporter)
		VALUES ($1, $2, 'defect', 2, 'open', $3, 'insult', $4) RETURNING id`, ids.New(), f.gymA, f.route, f.users["climber"])
	f.editProfile()
	profile := f.item("profile", f.users["climber"]).ID
	entryCase := f.call("operator", "POST", "/moderation/cases", `{"content_type":"competition_entry","content_id":"`+entry+`"}`, http.StatusOK)["id"].(string)
	taskCase := f.call("operator", "POST", "/moderation/cases", `{"content_type":"task","content_id":"`+task+`"}`, http.StatusOK)["id"].(string)

	for _, id := range []string{entryCase, taskCase, profile} {
		f.call("operator", "POST", "/moderation/"+id, action("hide"), http.StatusOK)
	}
	if n := f.count(`SELECT count(*) FROM events WHERE topic = $1 AND kind = 'competition.changed' AND payload->>'entry' = $2
		AND payload->>'kind' = 'entries' AND audience->'users' ? $3`, "competition_changes:"+competition, entry, f.users["climber"]); n != 1 {
		t.Errorf("hiding an entry sent %d owner competition changes", n)
	}
	if f.events("competition_changes:"+competition, "competition.changed") != 3 {
		t.Error("hiding an entry did not reach guests and other climbers")
	}
	if n := f.count(`SELECT count(*) FROM events WHERE topic = $1 AND kind = 'task.updated' AND payload->'record'->>'description' = ''
		AND audience->>'gym_perm' = $2`, "tasks:"+f.gymA, f.gymA+":manage_tasks"); n != 1 {
		t.Errorf("hiding a task sent %d task.updated events", n)
	}
	if n := f.count(`SELECT count(*) FROM events WHERE topic = $1 AND kind = 'user.updated' AND payload->'changed' ? 'firstname'
		AND payload->'record'->>'firstname' = '' AND NOT payload->'record' ? 'token_key'`, "user:"+f.users["climber"]); n != 1 {
		t.Errorf("hiding a profile sent %d user.updated events", n)
	}

	for _, id := range []string{entryCase, taskCase, profile} {
		f.call("operator", "POST", "/moderation/"+id, action("restore"), http.StatusOK)
	}
	if f.events("competition_changes:"+competition, "competition.changed") != 6 {
		t.Error("restoring an entry sent no competition change")
	}
	if f.count(`SELECT count(*) FROM events WHERE topic = $1 AND kind = 'task.updated' AND payload->'record'->>'description' = 'insult'`, "tasks:"+f.gymA) != 1 {
		t.Error("restoring a task sent no task.updated event")
	}
	restored := f.exec(`SELECT id FROM events WHERE topic = $1 AND kind = 'user.updated' AND payload->'record'->>'firstname' = 'Rude'
		ORDER BY id DESC LIMIT 1`, "user:"+f.users["climber"])
	testapp.WaitFor(t, func() bool {
		return f.count(`SELECT count(*) FROM event_claims WHERE event_id = $1::bigint AND handler = 'moderation.user'`, restored) == 1
	})
	for _, kind := range []string{"competition_entry", "task", "profile"} {
		var id string
		switch kind {
		case "competition_entry":
			id = entry
		case "task":
			id = task
		default:
			id = f.users["climber"]
		}
		if state := f.item(kind, id).State; state != "approved" {
			t.Errorf("%s case after restore = %s", kind, state)
		}
	}
}

func TestDeletedContentDropsHiddenFieldCases(t *testing.T) {
	f := newFixture(t)
	entry := f.entry()
	f.hiddenCase("competition_entry", entry)
	rating := f.rating("climber", "spam")
	f.call("operator", "POST", "/moderation/"+f.item("rating", rating).ID, action("hide"), http.StatusOK)

	f.exec(`DELETE FROM competition_entries WHERE id = $1 RETURNING id`, entry)
	f.publish("entry.deleted", "entry.deleted", map[string]string{"id": entry}, events.Audience{})
	f.gymChange("rating.deleted", rating)
	testapp.WaitFor(t, func() bool { _, ok := f.find("competition_entry", entry); return !ok })
	testapp.WaitFor(t, func() bool {
		return f.count(`SELECT count(*) FROM event_claims c JOIN events e ON e.id = c.event_id
			WHERE e.kind = 'rating.deleted' AND e.payload->'record'->>'id' = $1 AND c.handler = 'moderation.gym_changes'`, rating) == 2
	})
	if it, ok := f.find("rating", rating); !ok || it.State != "hidden" {
		t.Error("a hidden review lost its quarantine")
	}
}

func TestHiddenGymContentCannotBeReportedByOutsiders(t *testing.T) {
	f := newFixture(t)
	rating := f.rating("climber", "rude")
	f.exec(`UPDATE gyms SET hidden = true WHERE id = $1 RETURNING id`, f.gymA)
	body := `{"content_type":"rating","content_id":"` + rating + `","reason":"spam_fraud","explanation":"x","notifier_name":"N","notifier_email":"n@example.com","good_faith":true}`
	f.call("", "POST", "/reports", body, http.StatusBadRequest, "does not exist")
	f.call("setterA", "POST", "/reports", body, http.StatusCreated)
}

func TestCasesListTheActionsDecideAccepts(t *testing.T) {
	f := newFixture(t)
	f.user("staffOperator", f.gymA, "manage_comments")
	f.exec(`UPDATE users SET platform_admin = true WHERE id = $1 RETURNING id`, f.users["staffOperator"])
	f.user("reportsOnlyA", f.gymA, "manage_reports")
	f.exec(`INSERT INTO moderation_items (id, gym, content_type, content_id, author, state, snapshot) VALUES ($1, $2, 'beta_video', 'pendingbeta0002', $3, 'pending', $4) RETURNING id`,
		"pendingitem0002", f.gymA, f.users["climber"], map[string]any{"gym": f.gymA, "route": f.route, "url": "https://youtube.com/shorts/2"})
	visible := f.item("rating", f.rating("climber", "spam")).ID
	f.exec(`INSERT INTO moderation_items (id, gym, content_type, content_id, author, state, hidden_by, snapshot) VALUES ($1, $2, 'rating', 'gonerating00001', $3, 'hidden', 'platform', '{}') RETURNING id`,
		"platformhidden1", f.gymA, f.users["climber"])

	actionsOf := func(user, id string) []string {
		body := f.call(user, "GET", "/moderation/"+id, "", http.StatusOK)
		actions := []string{}
		for _, action := range body["actions"].([]any) {
			actions = append(actions, action.(string))
		}
		return actions
	}
	inGymInbox := func(user, id string) []string {
		for _, raw := range f.call(user, "GET", "/moderation/cases?gym=alpha", "", http.StatusOK)["items"].([]any) {
			item := raw.(map[string]any)
			if item["id"] == id {
				actions := []string{}
				for _, action := range item["actions"].([]any) {
					actions = append(actions, action.(string))
				}
				return actions
			}
		}
		t.Fatalf("%s missing from the gym inbox of %s", id, user)
		return nil
	}
	for _, c := range []struct {
		user, id string
		want     []string
	}{
		{"setterA", "pendingitem0002", []string{"reject", "approve"}},
		{"operator", "pendingitem0002", []string{"hide"}},
		{"staffOperator", "pendingitem0002", []string{"reject", "approve", "hide"}},
		{"reportsOnlyA", "pendingitem0002", []string{}},
		{"setterA", visible, []string{"approve", "hide"}},
		{"operator", visible, []string{"approve", "hide"}},
		{"setterA", "platformhidden1", []string{}},
		{"operator", "platformhidden1", []string{"restore"}},
		{"staffOperator", "platformhidden1", []string{"restore"}},
	} {
		got := actionsOf(c.user, c.id)
		if !slices.Equal(got, c.want) {
			t.Errorf("%s on %s: actions %v, want %v", c.user, c.id, got, c.want)
		}
		if inbox := inGymInbox(c.user, c.id); !slices.Equal(inbox, c.want) {
			t.Errorf("%s on %s in the gym inbox: actions %v, want %v", c.user, c.id, inbox, c.want)
		}
	}

	for _, state := range []string{"unreviewed", "approved", "pending", "hidden"} {
		for _, hiddenBy := range []string{"", "gym", "platform"} {
			for _, who := range [][2]bool{{false, false}, {false, true}, {true, false}, {true, true}} {
				it := Item{State: state, HiddenBy: hiddenBy}
				listed := allowedActions(it, who[0], who[1])
				for _, action := range decisionActions {
					accepted := (who[0] || who[1]) && allowed(it, action, who[0], who[1]) == nil
					if slices.Contains(listed, action) != accepted {
						t.Errorf("%s/%s platform=%v staff=%v: %s listed=%v accepted=%v", state, hiddenBy, who[0], who[1], action, !accepted, accepted)
					}
				}
			}
		}
	}

	f.call("staffOperator", "POST", "/moderation/pendingitem0002", action("hide"), http.StatusOK, `"hidden_by":"platform"`)
	f.call("reportsOnlyA", "POST", "/moderation/"+visible, action("hide"), http.StatusNotFound)
}

func TestReportsOnHiddenContentLinkTheHiddenCase(t *testing.T) {
	f := newFixture(t)
	it := f.call("operator", "POST", "/moderation/cases", `{"content_type":"route","content_id":"`+f.route+`"}`, http.StatusOK)
	f.call("adminA", "POST", "/moderation/"+it["id"].(string), action("hide"), http.StatusOK)
	f.report("route", f.route, "harassment")
	caseURL := "/alpha/manage/moderation?case=" + it["id"].(string)
	if got := f.notificationURL("report_filed"); got != caseURL {
		t.Errorf("report_filed url = %s, want the hidden case", got)
	}
	if got := f.notificationURL("report_decided_removed"); got != caseURL {
		t.Errorf("report_decided_removed url = %s, want the hidden case", got)
	}
}

func TestHiddenEntriesLeadToTheirCompetition(t *testing.T) {
	f := newFixture(t)
	entry := f.entry()
	competition := f.exec(`SELECT competition FROM competition_entries WHERE id = $1`, entry)
	it := f.call("operator", "POST", "/moderation/cases", `{"content_type":"competition_entry","content_id":"`+entry+`"}`, http.StatusOK)
	f.call("operator", "POST", "/moderation/"+it["id"].(string), action("hide"), http.StatusOK)
	if got := f.notificationURL("content_hidden"); got != "/alpha/competitions/"+competition {
		t.Errorf("content_hidden url = %s, want the competition", got)
	}
}

func TestOpeningARouteCaseNeedsManageRoutes(t *testing.T) {
	f := newFixture(t)
	f.user("commentsOnly", f.gymA, "manage_comments")
	body := `{"content_type":"route","content_id":"` + f.route + `"}`
	f.call("commentsOnly", "POST", "/moderation/cases", body, http.StatusForbidden)
	f.call("setterA", "POST", "/moderation/cases", body, http.StatusOK)
}

func TestDecisionMailNamesThePrivacyContact(t *testing.T) {
	f := newFixture(t)
	f.exec(`UPDATE gyms SET contact_email = 'info@example.com', report_email = 'desk@example.com',
		contacts = '[{"kind":"privacy","phone":"1"},{"kind":"privacy","email":"privacy@example.com"},{"kind":"privacy","email":"later@example.com"}]'
		WHERE id = $1 RETURNING id`, f.gymA)
	rating := f.rating("climber", "hate")
	report := f.report("rating", rating, "hate_speech")
	f.call("adminA", "POST", "/moderation/"+f.item("rating", rating).ID, `{"action":"hide","reason":"hate speech"}`, http.StatusOK)
	testapp.WaitFor(t, func() bool {
		return f.count(`SELECT count(*) FROM reports WHERE id = $1 AND notified_at IS NOT NULL`, report) == 1
	})
	named := false
	for _, m := range testapp.Mails(f.app) {
		if !slices.Contains(m.To, "n@example.com") {
			continue
		}
		named = named || strings.Contains(m.Text, "privacy@example.com")
		if strings.Contains(m.Text, "desk@example.com") || strings.Contains(m.Text, "info@example.com") || strings.Contains(m.Text, "later@example.com") {
			t.Errorf("a mail to the notifier names a non-privacy contact:\n%s", m.Text)
		}
	}
	if !named {
		t.Error("the decision mail does not name the privacy contact")
	}
}

func TestDeletingAReportedRouteDecidesItsReports(t *testing.T) {
	f := newFixture(t)
	report := f.report("route", f.route, "other")
	f.item("route", f.route)
	f.exec(`DELETE FROM routes WHERE id = $1 RETURNING id`, f.route)
	f.gymChange("route.deleted", f.route)
	testapp.WaitFor(t, func() bool {
		return f.count(`SELECT count(*) FROM reports WHERE id = $1 AND status = 'actioned' AND decision = 'content_removed'`, report) == 1
	})
}

func TestTheAuthorGetsOneStatementInTheirLanguage(t *testing.T) {
	f := newFixture(t)
	f.user("german", "")
	f.exec(`UPDATE users SET language = 'de' WHERE id = $1 RETURNING id`, f.users["german"])
	for author, reason := range map[string]string{"climber": "Insulting words.", "german": "Beleidigend."} {
		rating := f.rating(author, "rude")
		f.call("adminA", "POST", "/moderation/"+f.item("rating", rating).ID, `{"action":"hide","reason":"`+reason+`"}`, http.StatusOK)
	}
	testapp.WaitFor(t, func() bool {
		return len(f.mailsTo("climber@example.com")) > 0 && len(f.mailsTo("german@example.com")) > 0
	})

	english := f.mailsTo("climber@example.com")
	if len(english) != 1 {
		t.Fatalf("author got %d statements, want 1", len(english))
	}
	if m := english[0]; !strings.Contains(m.Subject, "has been hidden") || !strings.Contains(m.Text, "Insulting words.") ||
		!strings.Contains(m.Text, "Review") || !strings.Contains(m.Text, "out-of-court") {
		t.Errorf("statement = %s\n%s", m.Subject, m.Text)
	}
	german := f.mailsTo("german@example.com")
	if len(german) != 1 || !strings.Contains(german[0].Subject, "ausgeblendet") || !strings.Contains(german[0].Text, "Beleidigend.") ||
		strings.Contains(german[0].Text+german[0].Subject, "has been hidden") {
		t.Errorf("german statement = %+v", german)
	}
}

func TestEveryNotifierGetsAReceiptAndOneDecision(t *testing.T) {
	f := newFixture(t)
	rating := f.rating("climber", "rude")
	notifiers := []string{"first@example.com", "second@example.com"}
	for _, email := range notifiers {
		f.reportFrom("rating", rating, "harassment", email, "en")
	}
	f.call("adminA", "POST", "/moderation/"+f.item("rating", rating).ID, `{"action":"hide","reason":"Insulting."}`, http.StatusOK)
	testapp.WaitFor(t, func() bool {
		return f.count(`SELECT count(*) FROM reports WHERE notified_at IS NOT NULL AND receipt_sent`) == 2
	})
	for _, email := range notifiers {
		mails := f.mailsTo(email)
		if len(mails) != 2 || !strings.Contains(mails[0].Subject, "received") ||
			!strings.Contains(mails[1].Subject, "Decision") || !strings.Contains(mails[1].Text, "Insulting.") {
			t.Errorf("mails to %s = %+v", email, mails)
		}
	}
}

func TestAnonymousReportsCannotRelayOrRedirect(t *testing.T) {
	f := newFixture(t)
	for i, link := range []string{"javascript:alert(document.domain)", "https://spam.example/offer"} {
		recipient := "victim" + strconv.Itoa(i) + "@example.com"
		body := `{"content_type":"route","content_id":"` + f.route + `","content_url":"` + link + `","reason":"spam_fraud",` +
			`"explanation":"cheap-pills-at-spam.example","notifier_name":"WIN-A-PRIZE","notifier_email":"` + recipient + `","good_faith":true,"language":"fr"}`
		id := f.call("", "POST", "/reports", body, http.StatusCreated)["id"].(string)
		if got := f.exec(`SELECT content_url FROM reports WHERE id = $1`, id); got != "/route?id="+f.route {
			t.Errorf("report took the link %q", got)
		}
		testapp.WaitFor(t, func() bool { return len(f.mailsTo(recipient)) == 1 })
		receipt := f.mailsTo(recipient)[0]
		if !strings.Contains(receipt.HTML, id) || !strings.HasPrefix(receipt.Subject, "Nous avons reçu votre signalement") || !strings.Contains(receipt.HTML, `lang="fr"`) {
			t.Errorf("receipt = %s\n%s", receipt.Subject, receipt.HTML)
		}
		for _, injected := range []string{"WIN-A-PRIZE", "cheap-pills", "spam.example", "javascript:"} {
			if strings.Contains(receipt.HTML+receipt.Text, injected) {
				t.Errorf("receipt relays %q", injected)
			}
		}
	}
}
