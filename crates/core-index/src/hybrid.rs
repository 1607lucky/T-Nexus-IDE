use tnexus_protocol::SearchHit;

const EMBED_DIM: usize = 256;
const RRF_K: f32 = 60.0;

/// Embedded in-process hybrid search reranker combining BM25 rank with a 256-dim
/// hashed character-trigram + identifier-token cosine similarity vector via RRF.
pub fn rerank_hybrid_rrf(query: &str, bm25_hits: Vec<SearchHit>, top_k: usize) -> Vec<SearchHit> {
    if bm25_hits.len() <= 1 || top_k == 0 {
        return bm25_hits.into_iter().take(top_k).collect();
    }

    let q_vec = embed_text(query);
    let mut vec_scored: Vec<(usize, f32)> = bm25_hits
        .iter()
        .enumerate()
        .map(|(idx, hit)| {
            let doc_text = format!(
                "{} {} {}",
                hit.chunk.file_path,
                hit.chunk.symbol_name.as_deref().unwrap_or(""),
                hit.chunk.content
            );
            let d_vec = embed_text(&doc_text);
            (idx, cosine(&q_vec, &d_vec))
        })
        .collect();
    vec_scored.sort_by(|a, b| b.1.total_cmp(&a.1));

    let mut vec_ranks = vec![(bm25_hits.len(), 0.0f32); bm25_hits.len()];
    for (rank, (orig_idx, sim)) in vec_scored.iter().enumerate() {
        vec_ranks[*orig_idx] = (rank + 1, *sim);
    }

    let mut fused: Vec<(f32, SearchHit)> = bm25_hits
        .into_iter()
        .enumerate()
        .map(|(idx, mut hit)| {
            let bm25_rank = (idx + 1) as f32;
            let (vec_rank, sim) = vec_ranks[idx];
            let rrf_score =
                (1.0 / (RRF_K + bm25_rank)) + (1.0 / (RRF_K + vec_rank as f32)) + (0.01 * sim);
            hit.score = rrf_score;
            (rrf_score, hit)
        })
        .collect();

    fused.sort_by(|a, b| b.0.total_cmp(&a.0));
    fused.into_iter().take(top_k).map(|(_, h)| h).collect()
}

fn embed_text(text: &str) -> [f32; EMBED_DIM] {
    let mut vec = [0.0f32; EMBED_DIM];
    let lower = text.to_ascii_lowercase();
    for token in split_identifiers(&lower) {
        vec[hash_bucket(token.as_bytes())] += 2.0;
        let bytes = token.as_bytes();
        if bytes.len() >= 3 {
            for win in bytes.windows(3) {
                vec[hash_bucket(win)] += 1.0;
            }
        }
    }
    let norm: f32 = vec.iter().map(|v| v * v).sum::<f32>().sqrt();
    if norm > 0.0 {
        for v in &mut vec {
            *v /= norm;
        }
    }
    vec
}

fn split_identifiers(lower: &str) -> impl Iterator<Item = &str> {
    lower
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|s| s.len() >= 2)
}

fn hash_bucket(bytes: &[u8]) -> usize {
    let mut h: u32 = 2_166_136_261;
    for &b in bytes {
        h ^= u32::from(b);
        h = h.wrapping_mul(16_777_619);
    }
    (h as usize) % EMBED_DIM
}

pub fn rerank_with_embeddings(
    query_vec: &[f32],
    doc_vecs: &[Vec<f32>],
    bm25_hits: Vec<SearchHit>,
    top_k: usize,
) -> Vec<SearchHit> {
    if bm25_hits.len() <= 1 || doc_vecs.len() != bm25_hits.len() || top_k == 0 {
        return bm25_hits.into_iter().take(top_k).collect();
    }
    let mut scored: Vec<(usize, f32)> = doc_vecs
        .iter()
        .enumerate()
        .map(|(i, dv)| (i, cosine_slice(query_vec, dv)))
        .collect();
    scored.sort_by(|a, b| b.1.total_cmp(&a.1));

    let mut ranks = vec![(bm25_hits.len(), 0.0f32); bm25_hits.len()];
    for (rank, (orig_idx, sim)) in scored.iter().enumerate() {
        ranks[*orig_idx] = (rank + 1, *sim);
    }

    let mut fused: Vec<(f32, SearchHit)> = bm25_hits
        .into_iter()
        .enumerate()
        .map(|(idx, mut hit)| {
            let bm25_rank = (idx + 1) as f32;
            let (vec_rank, sim) = ranks[idx];
            let rrf = (1.0 / (RRF_K + bm25_rank)) + (1.0 / (RRF_K + vec_rank as f32)) + 0.02 * sim;
            hit.score = rrf;
            (rrf, hit)
        })
        .collect();
    fused.sort_by(|a, b| b.0.total_cmp(&a.0));
    fused.into_iter().take(top_k).map(|(_, h)| h).collect()
}

fn cosine(a: &[f32; EMBED_DIM], b: &[f32; EMBED_DIM]) -> f32 {
    a.iter().zip(b.iter()).map(|(x, y)| x * y).sum()
}

fn cosine_slice(a: &[f32], b: &[f32]) -> f32 {
    if a.is_empty() || a.len() != b.len() {
        return 0.0;
    }
    let dot: f32 = a.iter().zip(b.iter()).map(|(x, y)| x * y).sum();
    let na: f32 = a.iter().map(|x| x * x).sum::<f32>().sqrt();
    let nb: f32 = b.iter().map(|x| x * x).sum::<f32>().sqrt();
    if na > 0.0 && nb > 0.0 {
        dot / (na * nb)
    } else {
        0.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tnexus_protocol::CodeChunk;

    #[test]
    fn hybrid_rrf_boosts_semantically_aligned_chunk() {
        let hits = vec![
            SearchHit {
                score: 10.0,
                chunk: CodeChunk {
                    file_path: "misc.rs".to_string(),
                    start_line: 1,
                    end_line: 2,
                    symbol_name: Some("unrelated".to_string()),
                    content: "fn unrelated() {}".to_string(),
                },
            },
            SearchHit {
                score: 9.0,
                chunk: CodeChunk {
                    file_path: "auth_token.rs".to_string(),
                    start_line: 1,
                    end_line: 5,
                    symbol_name: Some("refresh_auth_token".to_string()),
                    content: "pub fn refresh_auth_token(token: &str) {}".to_string(),
                },
            },
        ];
        let ranked = rerank_hybrid_rrf("refresh auth token", hits, 2);
        assert_eq!(ranked[0].chunk.file_path, "auth_token.rs");
    }
}
