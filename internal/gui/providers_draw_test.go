package gui

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/yetone/magpie/internal/provider"
)

// A provider whose vendor list names image models says which, for its
// editor to list apart from the models agents chat with.
func TestProviderInfoListsImageModels(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	t.Setenv("USERPROFILE", os.Getenv("HOME"))
	t.Setenv("XDG_CONFIG_HOME", t.TempDir())
	t.Setenv("XDG_CACHE_HOME", t.TempDir())
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, `{"data":[{"id":"gpt-5.5"},{"id":"gpt-image-2"},{"id":"flux-kontext-pro"}]}`)
	}))
	defer up.Close()
	p := provider.Provider{ID: "relay", Name: "Relay", Chat: up.URL + "/v1", Key: "key"}
	if err := provider.Save(p); err != nil {
		t.Fatal(err)
	}
	if _, err := p.Fetch(t.Context()); err != nil {
		t.Fatal(err)
	}
	j := providerInfo(p, nil)
	if got := strings.Join(j.DrawIDs, ","); got != "gpt-image-2,flux-kontext-pro" || j.Draws != 2 || j.DrawPicks {
		t.Fatalf("drawIds %q draws %d, vendor picks %v", got, j.Draws, j.DrawPicks)
	}
	for _, m := range j.Models {
		if m.ID != "gpt-5.5" {
			t.Fatalf("image model %s among the chat ones", m.ID)
		}
	}
}

// bao on X: 添加供应商时，模型太多（生图、生视频、文本、嵌入混在一起）就不
// 能测单个模型，得保存后重新打开编辑器才能测。The add form's chips have no
// right-click Test of their own: the provider it is adding isn't saved, so
// there is no id to ask a test of. /api/provider/test takes the form as it
// stands for a new provider now, as /api/provider/list and /api/provider/detect
// do, and asks one model of it with the key typed — nothing saved.
func TestProviderTestAsksAnUnsavedProvider(t *testing.T) {
	home := sandboxHome(t)
	t.Setenv("CODEX_HOME", "")
	var asked []string
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		asked = append(asked, string(b))
		w.Header().Set("Content-Type", "application/json")
		io.WriteString(w, `{"id":"x","object":"chat.completion","choices":[{"index":0,"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":1}}`)
	}))
	defer up.Close()
	mux := http.NewServeMux()
	providerRoutes(mux, nil)
	body := `{"new":true,"typed":true,"name":"Relay","chat":"` + up.URL + `/v1","key":"sk-typed","test":["m-1"]}`
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest("POST", "/api/provider/test", strings.NewReader(body)))
	if w.Code != 200 {
		t.Fatalf("test of an unsaved provider: %d %s", w.Code, w.Body)
	}
	var got struct {
		Results []provider.Result `json:"results"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if len(got.Results) != 1 || got.Results[0].Model != "m-1" || !got.Results[0].OK {
		t.Fatalf("results %+v", got.Results)
	}
	if len(asked) == 0 || !strings.Contains(asked[0], `"m-1"`) {
		t.Fatalf("the vendor was asked %q", asked)
	}
	// nothing is saved: the provider the form named isn't on disk
	if _, err := provider.Find("relay"); err == nil {
		t.Fatal("the test saved the provider it asked about")
	}
	_ = home
}
