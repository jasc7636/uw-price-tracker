// Package access creates, stores and looks up the capability tokens.
//
// A token identifies its alliance and its role:
//
//	uwm_… member: read everything, upload
//	uwa_… admin:  everything
//	uwe_… edit:   change or delete the observations of one upload
//
// Admin and edit tokens are stored only as SHA-256 hashes. Member tokens are stored as
// a SHA-256 hash, to look them up, and encrypted with a key from the
// environment, so that the member link can be shown again.
package access

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/oklog/ulid/v2"
)

// Role is what a token allows.
type Role string

const (
	RoleMember Role = "member"
	RoleAdmin  Role = "admin"
	RoleEdit   Role = "edit"
)

const (
	memberPrefix = "uwm_"
	adminPrefix  = "uwa_"
	editPrefix   = "uwe_"
)

// KeySize is the length of the member-token encryption key (AES-256).
const KeySize = 32

// ErrUnknownToken means the token doesn't belong to any alliance: it is
// malformed, made up, or was replaced by a rotation.
var ErrUnknownToken = errors.New("unknown token")

// ErrUnknownAlliance means the alliance doesn't exist (any more).
var ErrUnknownAlliance = errors.New("unknown alliance")

// Principal is who a request acts as: an alliance and a role in it.
type Principal struct {
	AllianceID string
	Role       Role
	// EditToken is the id of an edit token (RoleEdit), which covers the
	// observations of one upload; 0 for the other roles.
	EditToken int64
}

// Alliance is an alliance with its member token.
type Alliance struct {
	ID          string
	Name        string
	CreatedAt   time.Time
	MemberToken string
}

// CreatedAlliance is a new alliance with both of its tokens. The admin token
// is available only here.
type CreatedAlliance struct {
	Alliance
	AdminToken string
}

// Store keeps alliances and their tokens in Postgres.
type Store struct {
	pool *pgxpool.Pool
	aead cipher.AEAD
	now  func() time.Time
}

// NewStore returns a store that encrypts member tokens with key, which must be
// KeySize bytes long.
func NewStore(pool *pgxpool.Pool, key []byte, now func() time.Time) (*Store, error) {
	if len(key) != KeySize {
		return nil, fmt.Errorf("member token key must be %d bytes, got %d", KeySize, len(key))
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	return &Store{pool: pool, aead: aead, now: now}, nil
}

// CreateAlliance creates an alliance with fresh member and admin tokens.
func (s *Store) CreateAlliance(ctx context.Context, name string) (CreatedAlliance, error) {
	id := ulid.Make().String()
	links, stored := s.newLinks(id)
	a := CreatedAlliance{
		Alliance: Alliance{
			ID:          id,
			Name:        name,
			CreatedAt:   s.now().UTC().Truncate(time.Microsecond),
			MemberToken: links.MemberToken,
		},
		AdminToken: links.AdminToken,
	}
	_, err := s.pool.Exec(ctx, `
		INSERT INTO alliances (id, name, created_at, member_token_hash, member_token_enc, admin_token_hash)
		VALUES ($1, $2, $3, $4, $5, $6)`,
		a.ID, a.Name, a.CreatedAt, stored.memberHash, stored.memberEnc, stored.adminHash)
	if err != nil {
		return CreatedAlliance{}, fmt.Errorf("creating alliance: %w", err)
	}
	return a, nil
}

// Links are an alliance's member and admin tokens.
type Links struct {
	MemberToken string
	AdminToken  string
}

// storedLinks are Links as the alliances table keeps them.
type storedLinks struct {
	memberHash, memberEnc, adminHash []byte
}

// newLinks returns fresh member and admin tokens for the alliance, and how
// they are stored.
func (s *Store) newLinks(allianceID string) (Links, storedLinks) {
	l := Links{MemberToken: newToken(memberPrefix), AdminToken: newToken(adminPrefix)}
	memberHash := hash(l.MemberToken)
	adminHash := hash(l.AdminToken)
	return l, storedLinks{
		memberHash: memberHash[:],
		memberEnc:  s.encrypt(allianceID, l.MemberToken),
		adminHash:  adminHash[:],
	}
}

// RotateLinks replaces the member and admin tokens of the alliance with
// fresh ones; the old ones are unknown from then on. Edit tokens stay.
func (s *Store) RotateLinks(ctx context.Context, allianceID string) (Links, error) {
	l, stored := s.newLinks(allianceID)
	tag, err := s.pool.Exec(ctx, `
		UPDATE alliances SET member_token_hash = $2, member_token_enc = $3, admin_token_hash = $4
		WHERE id = $1`,
		allianceID, stored.memberHash, stored.memberEnc, stored.adminHash)
	if err != nil {
		return Links{}, fmt.Errorf("rotating the links of alliance %s: %w", allianceID, err)
	}
	if tag.RowsAffected() != 1 {
		return Links{}, fmt.Errorf("rotating the links of alliance %s: %w", allianceID, ErrUnknownAlliance)
	}
	return l, nil
}

// ReplaceAdminToken replaces the admin token of the alliance with a fresh
// one and returns it; the old one is unknown from then on. The member token
// and edit tokens stay. It is the operator's way to recover a lost admin
// link.
func (s *Store) ReplaceAdminToken(ctx context.Context, allianceID string) (string, error) {
	token := newToken(adminPrefix)
	h := hash(token)
	tag, err := s.pool.Exec(ctx, "UPDATE alliances SET admin_token_hash = $2 WHERE id = $1", allianceID, h[:])
	if err != nil {
		return "", fmt.Errorf("replacing the admin token of alliance %s: %w", allianceID, err)
	}
	if tag.RowsAffected() != 1 {
		return "", fmt.Errorf("replacing the admin token of alliance %s: %w", allianceID, ErrUnknownAlliance)
	}
	return token, nil
}

// DeleteAlliance deletes the alliance with everything stored about it: its
// observations with their readings and jobs, its edit tokens, its unfinished
// uploads and its turn in the queue. Its media files are the caller's to
// remove, after this returns.
func (s *Store) DeleteAlliance(ctx context.Context, allianceID string) error {
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		// Keeps uploads from adding jobs. NO KEY, because a worker that holds a
		// job may still have to store the alliance's turn, which refers to this row.
		if _, err := tx.Exec(ctx, "SELECT FROM alliances WHERE id = $1 FOR NO KEY UPDATE", allianceID); err != nil {
			return fmt.Errorf("locking the alliance: %w", err)
		}
		// The queue functions lock a job before its observation. Deleting the
		// alliance alone would lock them the other way round: a deadlock.
		if _, err := tx.Exec(ctx, "SELECT FROM jobs WHERE alliance_id = $1 ORDER BY id FOR UPDATE", allianceID); err != nil {
			return fmt.Errorf("locking its jobs: %w", err)
		}
		tag, err := tx.Exec(ctx, "DELETE FROM alliances WHERE id = $1", allianceID)
		if err != nil {
			return err
		}
		if tag.RowsAffected() != 1 {
			return ErrUnknownAlliance
		}
		return nil
	})
	if err != nil {
		return fmt.Errorf("deleting alliance %s: %w", allianceID, err)
	}
	return nil
}

// Resolve returns the alliance and role of token, or ErrUnknownToken.
func (s *Store) Resolve(ctx context.Context, token string) (Principal, error) {
	var column string
	var role Role
	switch {
	case strings.HasPrefix(token, memberPrefix):
		column, role = "member_token_hash", RoleMember
	case strings.HasPrefix(token, adminPrefix):
		column, role = "admin_token_hash", RoleAdmin
	case strings.HasPrefix(token, editPrefix):
		return s.resolveEditToken(ctx, token)
	default:
		return Principal{}, ErrUnknownToken
	}
	h := hash(token)
	var id string
	err := s.pool.QueryRow(ctx, "SELECT id FROM alliances WHERE "+column+" = $1", h[:]).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return Principal{}, ErrUnknownToken
	}
	if err != nil {
		return Principal{}, fmt.Errorf("resolving token: %w", err)
	}
	return Principal{AllianceID: id, Role: role}, nil
}

// resolveEditToken returns the alliance of an edit token, or
// ErrUnknownToken. A token whose observations are all deleted is unknown.
func (s *Store) resolveEditToken(ctx context.Context, token string) (Principal, error) {
	h := hash(token)
	p := Principal{Role: RoleEdit}
	err := s.pool.QueryRow(ctx, `
		SELECT t.id, t.alliance_id FROM edit_tokens t
		WHERE t.token_hash = $1 AND EXISTS (SELECT FROM observations o WHERE o.edit_token_id = t.id)`,
		h[:]).Scan(&p.EditToken, &p.AllianceID)
	if errors.Is(err, pgx.ErrNoRows) {
		return Principal{}, ErrUnknownToken
	}
	if err != nil {
		return Principal{}, fmt.Errorf("resolving edit token: %w", err)
	}
	return p, nil
}

// NewEditToken returns a fresh edit token and its SHA-256 hash, which is
// what gets stored.
func NewEditToken() (token string, tokenHash []byte) {
	token = newToken(editPrefix)
	h := hash(token)
	return token, h[:]
}

// Alliance returns the alliance with the given id, including its member token.
func (s *Store) Alliance(ctx context.Context, id string) (Alliance, error) {
	a := Alliance{ID: id}
	var enc []byte
	err := s.pool.QueryRow(ctx,
		"SELECT name, created_at, member_token_enc FROM alliances WHERE id = $1", id,
	).Scan(&a.Name, &a.CreatedAt, &enc)
	if err != nil {
		return Alliance{}, fmt.Errorf("loading alliance %s: %w", id, err)
	}
	a.CreatedAt = a.CreatedAt.UTC()
	if a.MemberToken, err = s.decrypt(id, enc); err != nil {
		return Alliance{}, fmt.Errorf("decrypting member token of alliance %s: %w", id, err)
	}
	return a, nil
}

// newToken returns prefix followed by 256 random bits, base64url.
func newToken(prefix string) string {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		panic(err) // crypto/rand never fails on supported platforms
	}
	return prefix + base64.RawURLEncoding.EncodeToString(b)
}

func hash(token string) [sha256.Size]byte {
	return sha256.Sum256([]byte(token))
}

// encrypt seals the token as nonce || ciphertext. The alliance id is the
// associated data, so a ciphertext copied to another alliance doesn't open.
func (s *Store) encrypt(allianceID, token string) []byte {
	nonce := make([]byte, s.aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		panic(err)
	}
	return s.aead.Seal(nonce, nonce, []byte(token), []byte(allianceID))
}

func (s *Store) decrypt(allianceID string, sealed []byte) (string, error) {
	n := s.aead.NonceSize()
	if len(sealed) < n {
		return "", errors.New("ciphertext too short")
	}
	plain, err := s.aead.Open(nil, sealed[:n], sealed[n:], []byte(allianceID))
	if err != nil {
		return "", err
	}
	return string(plain), nil
}
