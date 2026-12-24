import { runOpenPositionsCycle } from './gpir-open-positions-lifecycle.mjs';

const digestPattern = /^[a-f0-9]{64}$/;

// The existing vacancy lifecycle supplies only source-verified candidates here.
// Runtime bindings own the restricted RAW write, Core decision, committed
// Primary edition, signed Secondary readback and final reader visibility.
export function runGovernedOpenPositionsCycle({ authority, rpc, ...options }) {
    for (const operation of ['stageRaw', 'decide', 'commitPrimary', 'verifySecondary', 'activate', 'retire', 'retireExpired']) {
        if (typeof authority?.[operation] !== 'function') throw Error('VACANCY_AUTHORITY_UNAVAILABLE');
    }

    return runOpenPositionsCycle({
        ...options,
        async rpc(name, args) {
            if (name === 'gpir_open_positions_retire_expired') return authority.retireExpired();
            if (name === 'gpir_open_positions_retire')
                return authority.retire(args.p_dedupe_key, args.p_reason);
            if (name !== 'gpir_open_positions_sync') return rpc(name, args);

            const listing = args.p_listing;
            const raw = await authority.stageRaw(listing);
            if (!raw?.id || raw.dedupeKey !== listing.dedupeKey || !digestPattern.test(raw.digest || ''))
                throw Error('VACANCY_RAW_RECEIPT_INVALID');
            const decision = await authority.decide(raw.id);
            if (decision?.rawId !== raw.id || decision.dedupeKey !== raw.dedupeKey || decision.digest !== raw.digest)
                throw Error('VACANCY_CORE_RECEIPT_INVALID');
            if (decision.status === 'UNCHANGED') {
                if (decision.accessClass !== 'ENTITLED') throw Error('VACANCY_CORE_APPROVAL_REQUIRED');
                return false;
            }
            if (decision.status !== 'APPROVED' || decision.accessClass !== 'ENTITLED' || !decision.id)
                throw Error('VACANCY_CORE_APPROVAL_REQUIRED');

            const edition = await authority.commitPrimary(decision.id);
            if (!edition?.id || edition.decisionId !== decision.id || edition.dedupeKey !== raw.dedupeKey ||
                edition.sourceDigest !== raw.digest || !digestPattern.test(edition.digest || ''))
                throw Error('VACANCY_PRIMARY_RECEIPT_INVALID');
            const mirror = await authority.verifySecondary(edition.id);
            if (mirror?.status !== 'VERIFIED' || mirror.editionId !== edition.id || mirror.digest !== edition.digest)
                throw Error('VACANCY_SIGNED_READBACK_REQUIRED');
            return authority.activate({ decisionId: decision.id, editionId: edition.id, digest: edition.digest });
        }
    });
}
