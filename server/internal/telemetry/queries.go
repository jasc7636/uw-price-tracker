package telemetry

import (
	"context"
	"errors"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"go.opentelemetry.io/otel/codes"
	semconv "go.opentelemetry.io/otel/semconv/v1.45.0"
	"go.opentelemetry.io/otel/trace"
)

// QueryTracer returns a tracer for pgx that gives every query within a
// request a span: from sending it to reading its last row. Queries outside of
// a request, such as those of the health check and the media cleanup, get none.
func (t *Telemetry) QueryTracer() pgx.QueryTracer { return queryTracer{t.Tracer()} }

type queryTracer struct{ tracer trace.Tracer }

type querySpanKey struct{}

// TraceQueryStart records the statement's text, which has placeholders. The
// arguments in data.Args must never be recorded.
func (q queryTracer) TraceQueryStart(ctx context.Context, _ *pgx.Conn, data pgx.TraceQueryStartData) context.Context {
	if !trace.SpanContextFromContext(ctx).IsValid() {
		return ctx
	}
	ctx, span := q.tracer.Start(ctx, statementName(data.SQL), trace.WithSpanKind(trace.SpanKindClient),
		trace.WithAttributes(semconv.DBSystemNamePostgreSQL, semconv.DBQueryText(data.SQL)))
	return context.WithValue(ctx, querySpanKey{}, span)
}

// TraceQueryEnd marks a failed query as an error, with Postgres's error code if
// there is one. The error's text stays out, because it can quote values. The
// server's log has it.
func (q queryTracer) TraceQueryEnd(ctx context.Context, _ *pgx.Conn, data pgx.TraceQueryEndData) {
	span, ok := ctx.Value(querySpanKey{}).(trace.Span)
	if !ok {
		return
	}
	defer span.End()
	if data.Err == nil {
		return
	}
	span.SetStatus(codes.Error, "")
	var pgErr *pgconn.PgError
	if errors.As(data.Err, &pgErr) {
		span.SetAttributes(semconv.DBResponseStatusCode(pgErr.Code))
	}
}

// statementName is the statement's first word, e.g. SELECT.
func statementName(sql string) string {
	words := strings.Fields(sql)
	if len(words) == 0 {
		return "query"
	}
	return strings.ToUpper(words[0])
}
