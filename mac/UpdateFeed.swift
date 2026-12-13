import Foundation

extension SuperARelease {
    // Sort numerically by major, minor, patch, then channel and CI run.
    // A stable release outranks every preview of the same base version.
    private static func feedRank(_ item: Release) -> [Int]? {
        guard !item.draft, item.tag_name.first == "v" else { return nil }
        let parts = String(item.tag_name.dropFirst()).components(separatedBy: "-preview.")
        guard let version = try? components(parts[0]) else { return nil }
        if !item.prerelease { return parts.count == 1 ? version + [1, 0] : nil }
        guard parts.count == 2, let run = Int(parts[1]), run > 0, String(run) == parts[1] else { return nil }
        return version + [0, run]
    }

    static func candidate(_ data: Data, current: String, previewBuild: Int,
                          arch: String = architecture) throws -> SuperARelease? {
        guard previewBuild > 0, ["arm64", "x86_64"].contains(arch), data.count <= 2_000_000,
              let feed = try? JSONDecoder().decode([Release].self, from: data), feed.count <= 20
        else { throw UpdateFailure.invalidRelease }
        let installed = try components(current) + [0, previewBuild]
        let name = "SuperA-\(arch).dmg"
        var best: (release: Release, rank: [Int])?
        for item in feed {
            guard let rank = feedRank(item), item.assets.contains(where: { $0.name == name }) else { continue }
            guard item.html_url == "\(repository)/tag/\(item.tag_name)" else { throw UpdateFailure.invalidRelease }
            if let best, !best.rank.lexicographicallyPrecedes(rank) { continue }
            best = (item, rank)
        }
        guard let best else { throw UpdateFailure.noPublicRelease }
        guard installed.lexicographicallyPrecedes(best.rank) else { return nil }
        // A broken newest asset must fail verification, not silently fall back.
        return try validated(best.release, version: String(best.release.tag_name.dropFirst()), arch: arch)
    }
}
