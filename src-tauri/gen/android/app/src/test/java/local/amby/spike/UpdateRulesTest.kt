package local.amby.spike

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class UpdateRulesTest {
  private val old = setOf("old")
  private val new = setOf("new")

  @Test
  fun equalSignersAreAccepted() {
    assertTrue(signersAccepted(old, old, emptySet()))
    assertTrue(signersAccepted(setOf("a", "b"), setOf("b", "a"), emptySet()))
  }

  @Test
  fun aRotatedKeyIsAcceptedWhenItsHistoryHoldsTheInstalledOne() {
    assertTrue(signersAccepted(old, new, setOf("old", "new")))
    assertFalse(signersAccepted(old, new, setOf("new")))
    assertFalse(signersAccepted(old, new, emptySet()))
  }

  @Test
  fun severalSignersMustBeEqual() {
    assertFalse(signersAccepted(old, setOf("new", "other"), setOf("old")))
    assertFalse(signersAccepted(setOf("old", "b"), new, setOf("old", "b", "new")))
    assertFalse(signersAccepted(emptySet(), emptySet(), emptySet()))
  }

  @Test
  fun aWaitingConfirmationIsOpenedOnlyInFront() {
    assertEquals(ConfirmStep.WAIT, confirmStep(front = false, hasWindow = true, opened = false, frontPolls = 0))
    assertEquals(ConfirmStep.OPEN, confirmStep(front = true, hasWindow = true, opened = false, frontPolls = 1))
  }

  @Test
  fun aConfirmationThatCannotBeShownEnds() {
    // The process died: there is no window to open and none was opened by this one.
    assertEquals(ConfirmStep.GIVE_UP, confirmStep(front = true, hasWindow = false, opened = false, frontPolls = 1))
  }

  @Test
  fun aWindowLeftWithoutAnAnswerEndsAfterAWhile() {
    // Right after an answer the result may still be on its way, and an accepted install takes time.
    assertEquals(ConfirmStep.WAIT, confirmStep(front = true, hasWindow = false, opened = true, frontPolls = 1))
    assertEquals(
      ConfirmStep.WAIT,
      confirmStep(front = true, hasWindow = false, opened = true, frontPolls = UNANSWERED_POLLS - 1),
    )
    assertEquals(
      ConfirmStep.GIVE_UP,
      confirmStep(front = true, hasWindow = false, opened = true, frontPolls = UNANSWERED_POLLS),
    )
    assertEquals(ConfirmStep.WAIT, confirmStep(front = false, hasWindow = false, opened = true, frontPolls = 0))
  }
}
