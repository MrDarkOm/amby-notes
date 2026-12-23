import { configure } from "@testing-library/dom"

// The markdown preview loads its editor lazily; on a slow runner (or Windows under full-suite
// parallel load) five seconds is not enough for findBy*/waitFor.
configure({ asyncUtilTimeout: 12_000 })
