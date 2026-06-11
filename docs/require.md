Bài tập 6.4 — Web Trigger: GitHub Webhook
Mục tiêu: Thực hành web trigger nhận HTTP request từ bên ngoài.

Tạo webtrigger với response type: dynamic

Handler nhận POST request, parse body JSON

Đọc event type từ query parameter (?event=push)

Validate: nếu method không phải POST -> trả về 405

Xử lý: tìm Jira issue keys trong body.message (regex [A-Z]+-\d+)

Với mỗi key tìm thấy: thêm comment "Được mention trong request"

Trả về { processed: true, issuesFound: [...] }

Test bằng curl:

Test Web Trigger bằng curl

$ curl -X POST "https://...webtrigger-url..." \

-H "Content-Type: application/json" \

-d '{"message": "Fix bug in PROJ-123 and PROJ-456", "author": "dev"}'